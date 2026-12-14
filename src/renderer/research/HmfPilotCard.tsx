import { Icon } from "../components/Icon";
import { downloadText } from "../utils/download";
import {
  pilotBoundary, pilotConditions, pilotCsv, pilotDecisions, pilotMarkdown,
  pilotQC, pilotReadout, pilotRecipe, pilotReferences, pilotRows, pilotSteps, stockLabels,
} from "./hmfPilot";
import "./hmfPilot.css";

export function HmfPilotCard({ supplemental }: { supplemental: boolean }) {
  return <section className="hmf-pilot" aria-label="HMF 首轮可行性小试">
    <header>
      <h3><Icon name="flask" size={17} />HMF → DFF · 首轮小试</h3>
      <small>候选条件 · 未验证</small>
    </header>
    {supplemental && <p className="hmf-supplement">这是根据旧对话补充的建议。原对话和已保存笔记保持不变，可单独下载小试方案。</p>}
    <p>{pilotRecipe}</p>
    <p>{pilotConditions}</p>
    <div className="hmf-group-list">
      <div><strong>4 瓶</strong>完整体系，分别在 0、15、45、120 min 结束。</div>
      <div><strong>3 瓶</strong>无铜、无 ABNO、仅 HMF 与乙腈，各做 120 min。</div>
      <div><strong>2 瓶</strong>无底物基质空白和乙腈挥发空白，各做 120 min。</div>
    </div>
    <p>先用五种标准品和基质加标验证分离、回收与终止。A 批合格后，独立重复 B 批。{pilotReadout}</p>
    <p className="hmf-caution">乙腈易燃。仅限经批准的通风、无点火源环境，操作前需实验室审核。</p>
    <div className="study-actions">
      <button type="button" className="button primary-button"
        onClick={() => downloadText("HMF-DFF_分瓶与记录.csv", pilotCsv(), "text/csv;charset=utf-8")}>
        <Icon name="import" size={15} />下载 18 瓶移液表
      </button>
      <button type="button" className="button secondary-button"
        onClick={() => downloadText("HMF-DFF_首轮小试.md", pilotMarkdown())}>下载小试方案</button>
    </div>
    <details>
      <summary>逐瓶移液量与加料顺序</summary>
      <p>表内均为乙腈储液的移液体积（µL）。核对溶解性和储液浓度，两批独立配制。</p>
      <div className="study-table">
        <table>
          <thead><tr><th>样品编号</th><th>条件</th><th>min</th>{stockLabels.map(label => <th key={label}>{label}</th>)}</tr></thead>
          <tbody>{pilotRows.map(row => <tr key={row.id}><th>{row.id}</th><td>{row.name}</td><td>{row.min}</td>
            {row.volumes.map((v,i) => <td key={i}>{v}</td>)}</tr>)}</tbody>
        </table>
      </div>
      {pilotSteps.slice(1, 5).map(step => <p key={step}>{step}</p>)}
    </details>
    <details>
      <summary>HPLC 质控与下一轮决策</summary>
      {[pilotSteps[0], ...pilotQC, ...pilotDecisions].map(step => <p key={step}>{step}</p>)}
    </details>
    <details>
      <summary>配方出处和证据边界</summary>
      <p>{pilotBoundary}</p>
      <p>项目 SRC-03 §2.4.1 为安息香配方。Hansen 等的 HMF 研究使用 CuCl/TEMPO，不能把该收率套用到 Cu(I)/ABNO。</p>
      {pilotReferences.map(r => <p key={r.url}><a href={r.url} target="_blank" rel="noopener noreferrer">{r.name} ↗</a></p>)}
    </details>
  </section>;
}
