import { useRef, useState, type ChangeEvent } from "react";
import {
  fermiFromOutcar,
  workFunction,
  type ElectronicVolume,
  type WorkFunction,
} from "../../shared/wavefunction";
import { downloadText } from "../utils/download";
interface Props {
  volume: ElectronicVolume;
  field: number;
  axis: number;
  filename: string;
  onError: (message: string) => void;
}
export function PotentialPanel({
  volume,
  field,
  axis,
  filename,
  onError: setError,
}: Props) {
  const [potentialConfirmed, setPotentialConfirmed] = useState(false),
    [vacuumLower, setVacuumLower] = useState(""),
    [vacuumUpper, setVacuumUpper] = useState(""),
    [fermi, setFermi] = useState(""),
    [workResult, setWorkResult] = useState<WorkFunction>();
  const outcarRef = useRef<HTMLInputElement>(null);
  const readOutcar = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.size > 64 * 1024 * 1024) {
      setError("OUTCAR超过64MB，请输入已核实费米能。");
      return;
    }
    const value = fermiFromOutcar(await file.text());
    if (value === undefined) setError("未识别E-fermi或Fermi energy字段。");
    else setFermi(String(value));
  };
  return (
    <section className="wf-panel">
      <h3>功函数</h3>
      <div className="wf-controls">
        <label>
          真空平台下界 / Å
          <input
            value={vacuumLower}
            onChange={(e) => {
              setVacuumLower(e.target.value);
              setWorkResult(undefined);
            }}
            type="number"
            step="any"
          />
        </label>
        <label>
          上界 / Å
          <input
            value={vacuumUpper}
            onChange={(e) => {
              setVacuumUpper(e.target.value);
              setWorkResult(undefined);
            }}
            type="number"
            step="any"
          />
        </label>
        <label>
          费米能 / eV
          <input
            value={fermi}
            onChange={(e) => {
              setFermi(e.target.value);
              setWorkResult(undefined);
            }}
            type="number"
            step="any"
          />
        </label>
        <button className="button" onClick={() => outcarRef.current?.click()}>
          读取OUTCAR费米能
        </button>
        <input
          type="file"
          ref={outcarRef}
          hidden
          onChange={(e) => void readOutcar(e)}
        />
      </div>
      <label className="wf-row">
        <input
          type="checkbox"
          checked={potentialConfirmed}
          onChange={(e) => {
            setPotentialConfirmed(e.target.checked);
            setWorkResult(undefined);
          }}
        />
        已核实势的设置与共同能量参考，并选择了表面外的真空平台。
      </label>
      <button
        className="button"
        onClick={() => {
          try {
            if (!vacuumLower.trim() || !vacuumUpper.trim() || !fermi.trim())
              throw new Error("请填写平台上下界与显式费米能。");
            setWorkResult(
              workFunction(
                volume,
                field,
                axis,
                Number(vacuumLower),
                Number(vacuumUpper),
                Number(fermi),
                potentialConfirmed,
              ),
            );
          } catch (e) {
            setError(String(e));
          }
        }}
      >
        计算功函数
      </button>
      {workResult && (
        <>
          <p>
            Φ = V真空 − E费米 = {workResult.workFunction.toPrecision(8)}{" "}
            eV；V真空 {workResult.vacuumPotential.toPrecision(8)} eV
          </p>
          <p className="wf-hint">
            {workResult.samples}平面；标准差{" "}
            {workResult.standardDeviation.toPrecision(5)} eV；极差{" "}
            {workResult.spread.toPrecision(5)} eV；斜率{" "}
            {workResult.slope.toPrecision(5)} eV/Å。平台是否合理仍需物理核验。
          </p>
          <button
            className="button"
            onClick={() =>
              downloadText(
                filename + "-work-function.json",
                JSON.stringify(workResult, null, 2),
                "application/json",
              )
            }
          >
            导出功函数记录
          </button>
        </>
      )}
    </section>
  );
}
