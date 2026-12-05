/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, you can obtain one at https://mozilla.org/MPL/2.0/.
 */
    let illuminate3DDialog;

    function illuminatePreviewInput(fragment) {
      const original = mol;
      const ids = new Set(fragment.map(atom => atom.id));
      try {
        mol = {
          ...original,
          atoms: fragment,
          bonds: fragBonds(original, fragment),
          rings: (original.rings || []).filter(ring => ring.ids.every(id => ids.has(id))),
        };
        if (fragment.some(atom => atom.label && atom.grp)) mol = expandedCopy();
        if (fragments().length !== 1 || mol.atoms.some(atom => atom.label || atom.multi))
          throw new Error('当前结构含有无法转换为单个分子的片段或标签。');
        const atoms = numOrder(mol.atoms);
        if (atoms.every(atom => Number.isFinite(atom.z))) return { geometry: xyzSheet(atoms) };
        if (atoms.every(atom => Number.isFinite(atom.d3)))
          return { geometry: xyzSheet(atoms.map(atom => ({ ...atom, z: atom.d3 }))) };
        return { molfile: molBlock(atoms, mol.bonds, '') };
      } finally {
        mol = original;
      }
    }

    async function illuminatePreview3D() {
      if (illuminate3DDialog?.open) {
        illuminate3DDialog.close();
        return;
      }

      const all = fragments();
      const selected = all.filter(fragment => fragment.some(atom => sel.has(atom.id)));
      const targets = selected.length ? selected : all;
      if (targets.length !== 1) {
        toast(targets.length ? '请先选中一个分子，再打开 3D 预览。' : '请先绘制或导入一个分子。', true);
        return;
      }

      const dialog = document.createElement('dialog');
      dialog.className = 'illuminate-3d-preview';
      dialog.setAttribute('aria-labelledby', 'illuminate-3d-title');
      dialog.innerHTML = `
        <div class="illuminate-3d-header">
          <h2 id="illuminate-3d-title" tabindex="-1" autofocus>3D 结构预览</h2>
          <button class="btn ghost sm" type="button" title="关闭（空格或 Esc）" aria-label="关闭 3D 预览">关闭</button>
        </div>
        <p class="illuminate-3d-status" role="status">正在生成三维构象…</p>
        <div class="illuminate-3d-view" hidden>
          <canvas role="img" aria-label="分子三维球棍模型"></canvas>
          <div class="illuminate-3d-controls">
            <span>拖动旋转 · 滚轮缩放 · 双击复位</span>
            <label><input type="checkbox">显示全部氢原子</label>
          </div>
        </div>`;
      const status = dialog.querySelector('.illuminate-3d-status');
      const view = dialog.querySelector('.illuminate-3d-view');
      const canvas = view.querySelector('canvas');
      const hydrogens = view.querySelector('input');
      let resize;
      dialog.querySelector('button').addEventListener('click', () => dialog.close());
      dialog.addEventListener('keydown', event => event.stopPropagation());
      dialog.addEventListener('close', () => {
        resize?.disconnect();
        dialog.remove();
        if (illuminate3DDialog === dialog) illuminate3DDialog = undefined;
      }, { once: true });
      illuminate3DDialog = dialog;
      document.body.append(dialog);
      dialog.showModal();

      try {
        const input = illuminatePreviewInput(targets[0]);
        const result = input.geometry ?? await xyzRun(input.molfile, { maxConfs: 4, maxMs: 4000 });
        if (!dialog.open) return;
        if (result.stereoKept === false) throw new Error('生成的构象与原图的立体化学不一致。');
        const frame = {
          nodes: result.atoms.map(atom => ({ el: atom.el, p: [atom.x, atom.y, atom.z] })),
          bonds: result.bonds.map(([a, b]) => [a - 1, b - 1]),
        };
        status.hidden = true;
        view.hidden = false;
        const viewer = illuminateXYZViewer([frame], canvas, hydrogens);
        viewer.draw();
        resize = new ResizeObserver(viewer.draw);
        resize.observe(canvas);
      } catch (error) {
        if (dialog.open) {
          view.hidden = true;
          status.hidden = false;
          status.textContent = '无法显示三维结构。' + (error?.message || '');
        }
      }
    }

    document.addEventListener('keydown', event => {
      const space = event.code === 'Space' && !event.defaultPrevented && !event.isComposing &&
        !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey;
      const control = event.target.closest?.('input, textarea, select, button, a, [contenteditable], [role="button"]');
      if (illuminate3DDialog?.open) {
        if (event.key !== 'Escape' && (!space || control)) return;
      } else {
        if (!space || control || capturing || document.querySelector('.askbox:not([hidden]), dialog[open]')) return;
        const target = event.target;
        if (target !== document.body && target !== document.documentElement && !target.closest?.('#cv')) return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!event.repeat) void illuminatePreview3D();
    }, true);
