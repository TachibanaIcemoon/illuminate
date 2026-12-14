/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 *
 * illuminate adapter for Reactio Draw's local embedded editor.
 */
    async function illuminateDrawingCommand(operation, args) {
      if (operation === 'illuminate-snapshot') return fileBody('reactio');
      if (operation === 'illuminate-preview-3d') {
        if (args.dismiss === true) illuminate3DDialog?.close();
        else void illuminatePreview3D();
        return null;
      }
      if (operation === 'illuminate-preview') {
        if (!mol.atoms.length && !mol.arrows.length && !mol.texts.length) return null;
        const scale = mol.atoms.length <= 24 && !mol.arrows.length ? 3 : 0.85;
        const image = await ReactioAPI.run('picture', { scale });
        return 'data:image/png;base64,' + image.png;
      }
      if (operation === 'illuminate-smiles') {
        const text = String(args.text || '').trim();
        if (!text || text.length > 20000) throw new Error('请输入有效的分子或反应 SMILES。');
        const reaction = text.split('>');
        if (reaction.length !== 1 && (reaction.length !== 3 || !reaction[0] || !reaction[2]))
          throw new Error('反应 SMILES 需要给出反应物和产物。');
        return ReactioAPI.run(reaction.length === 3 ? 'addReaction' : 'addSmiles', { smiles: text });
      }
      if (operation === 'illuminate-import') {
        if (!['cdx', 'cdxml'].includes(args.format) || !(args.bytes instanceof ArrayBuffer) ||
          !args.bytes.byteLength || args.bytes.byteLength > 16 * 1024 * 1024)
          throw new Error('请选择有效的 CDX 或 CDXML 文件。');
        const bytes = new Uint8Array(args.bytes);
        if (args.format === 'cdx') {
          if (bytes.length < 30 || String.fromCharCode(...bytes.subarray(0, 8)) !== 'VjCD0100')
            throw new Error('文件没有有效的二进制 CDX 标识。');
          // Some ChemDraw files use an implicit Document with six padding bytes.
          // Make that object explicit for Reactio Draw without rewriting its contents.
          const view = new DataView(bytes.buffer);
          if (view.getUint16(28, true) !== 0x8000 && bytes.subarray(22, 28).every(byte => byte === 0))
            view.setUint16(22, 0x8000, true);
        }
        if (!openExternal('drawing.' + args.format, bytes)) throw new Error('无法从该文件读出 ChemDraw 图稿。');
        return { opened: true };
      }
      if (operation === 'illuminate-export') {
        if (!['cdx', 'cdxml'].includes(args.format)) throw new Error('请选择 CDX 或 CDXML。');
        const output = fileBody(args.format);
        return typeof output === 'string' ? output : output.buffer.slice(output.byteOffset, output.byteOffset + output.byteLength);
      }
      if (!['set', 'version'].includes(operation)) throw new Error('当前编辑器接口不支持该指令。');
      return ReactioAPI.run(operation, args);
    }
    document.addEventListener('drop', event => {
      const files = Array.from(event.dataTransfer?.files || []);
      if (!files.length || files.every(file => file.type.startsWith('image/'))) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      tell({ event: 'illuminate-files', files });
    }, true);
    document.addEventListener('keydown', event => {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && ['n', 'o', 's'].includes(event.key.toLowerCase())) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    }, true);
