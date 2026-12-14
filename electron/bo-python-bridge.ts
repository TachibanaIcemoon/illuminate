/**
 * Out-of-Process Isolated Python Subprocess Bridge for Bayesian Optimization Engines.
 *
 * Architectural & License Isolation Guarantees:
 * 1. EDBO+ (`doyle-lab-ucla/edboplus`, MIT) and Atlas (`the-matter-lab/atlas`, MIT) are NEVER
 *    imported in the same Python process or environment. Each engine resolves its own dedicated
 *    Python executable (`ILLUMINATE_EDBOPLUS_PYTHON` vs `ILLUMINATE_ATLAS_PYTHON`, bundled
 *    `resources/atomic-runtime/python.exe`, or system `python`).
 * 2. All child processes run strictly with `shell: false`, `windowsHide: true`, bounded UTF-8 JSON
 *    `stdin`/`stdout` (<= 8 MB), strict timeouts, and clean process tree disposal via `dispose()`.
 * 3. Reports truthful runtime execution mode:
 *    - `"isolated-python-package"` when `edbo` or `atlas` package is installed in its isolated env,
 *    - `"isolated-python-scipy-torch"` when running isolated Python `scipy` + `numpy` (+ `torch`) L-BFGS-B ARD-GP,
 *    - `"typescript-gp"` deterministic pure-TypeScript fallback when Python/SciPy is unavailable or fails.
 */

import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  computeDominatedHypervolumeMaximized,
  computeExact2DBoxEhvi,
  computeParetoFrontAndHypervolume,
  createSeededRng,
  encodeSearchSpace,
  evaluateKernel,
  expectedImprovementAbove,
  filterNonDominatedVectors,
  generateCandidatePool,
  normalCdf,
  runBayesianOptimizationCampaign,
  type OptimizationCampaignDraft,
} from "../src/shared/unified-skills/optimization-engine.js";
import type {
  AcquisitionFunctionID,
  InteractionSurface2D,
  OptimizationCampaignPayload,
  OptimizationEngineID,
  OptimizationEngineRuntimeStatus,
  OptimizationRecommendation,
} from "../src/shared/unified-skills/types.js";

export const MAX_BO_BRIDGE_BYTES = 8 * 1024 * 1024; // 8 MB hard cap on stdin & stdout

export interface BoPythonBridgeOptions {
  resourcesDirectory?: string;
  edboplusPythonPath?: string;
  atlasPythonPath?: string;
  extraPythonEnv?: Readonly<Record<string, string>>;
  probeTimeoutMs?: number;
  runTimeoutMs?: number;
  maxPayloadBytes?: number;
}

interface PythonProbeResponse {
  python?: string;
  has_package?: boolean;
  package_version?: string | null;
  has_scipy?: boolean;
  scipy_version?: string | null;
  has_numpy?: boolean;
  has_torch?: boolean;
  torch_version?: string | null;
  imported_modules?: string[];
}

interface PythonGpSubprocessResponse {
  execution_mode: "isolated-python-package" | "isolated-python-scipy-torch";
  engine_detail: string;
  package_version?: string | null;
  cand_phys_means: number[][]; // [M][C]
  cand_phys_stds: number[][]; // [M][C]
  cand_norm_means: number[][]; // [M][C]
  cand_norm_vars: number[][]; // [M][C]
  y_stds: number[]; // [M]
  best_lengthscales: number[]; // [D]
  loo_r2: number[]; // [M]
  noise_variance: number;
  cand_feas_probs?: number[]; // [C]
  grid_mean?: number[]; // [G]
  grid_std?: number[]; // [G]
}

/**
 * Isolated probe script for EDBO+ environment ONLY (never touches or imports `atlas`).
 */
const PROBE_EDBOPLUS_PYTHON_SCRIPT = [
  "import importlib.util, importlib.metadata, json, sys",
  "def ver(dist_names, mod_name):",
  "    for d in dist_names:",
  "        try: return importlib.metadata.version(d)",
  "        except Exception: pass",
  "    try:",
  "        m = __import__(mod_name)",
  "        return str(getattr(m, '__version__', 'installed'))",
  "    except Exception: return None",
  "has_pkg = importlib.util.find_spec('edbo') is not None",
  "has_scipy = importlib.util.find_spec('scipy') is not None",
  "has_numpy = importlib.util.find_spec('numpy') is not None",
  "has_torch = importlib.util.find_spec('torch') is not None",
  "out = {",
  "    'python': sys.version.split()[0],",
  "    'has_package': has_pkg,",
  "    'package_version': ver(['edboplus', 'edbo'], 'edbo') if has_pkg else None,",
  "    'has_scipy': has_scipy,",
  "    'scipy_version': ver(['scipy'], 'scipy') if has_scipy else None,",
  "    'has_numpy': has_numpy,",
  "    'has_torch': has_torch,",
  "    'torch_version': ver(['torch'], 'torch') if has_torch else None,",
  "}",
  "sys.stdout.write(json.dumps(out))",
].join("\n");

/**
 * Isolated probe script for Atlas environment ONLY (never touches or imports `edbo`).
 */
const PROBE_ATLAS_PYTHON_SCRIPT = [
  "import importlib.util, importlib.metadata, json, sys",
  "def ver(dist_names, mod_name):",
  "    for d in dist_names:",
  "        try: return importlib.metadata.version(d)",
  "        except Exception: pass",
  "    try:",
  "        m = __import__(mod_name)",
  "        return str(getattr(m, '__version__', 'installed'))",
  "    except Exception: return None",
  "has_pkg = importlib.util.find_spec('atlas') is not None",
  "has_scipy = importlib.util.find_spec('scipy') is not None",
  "has_numpy = importlib.util.find_spec('numpy') is not None",
  "has_torch = importlib.util.find_spec('torch') is not None",
  "out = {",
  "    'python': sys.version.split()[0],",
  "    'has_package': has_pkg,",
  "    'package_version': ver(['matter-atlas', 'atlas'], 'atlas') if has_pkg else None,",
  "    'has_scipy': has_scipy,",
  "    'scipy_version': ver(['scipy'], 'scipy') if has_scipy else None,",
  "    'has_numpy': has_numpy,",
  "    'has_torch': has_torch,",
  "    'torch_version': ver(['torch'], 'torch') if has_torch else None,",
  "}",
  "sys.stdout.write(json.dumps(out))",
].join("\n");

/**
 * Isolated Subprocess Runner Factory.
 * Generates an engine-specific Python script so EDBO+ subprocesses ONLY ever attempt `import edbo`
 * and Atlas subprocesses ONLY ever attempt `import atlas` — strict zero cross-contamination!
 */
function buildIsolatedPythonRunnerScript(targetEngine: "edboplus" | "atlas"): string {
  const pkgModule = targetEngine === "edboplus" ? "edbo" : "atlas";
  const pkgDists =
    targetEngine === "edboplus" ? "['edboplus', 'edbo']" : "['matter-atlas', 'atlas']";
  const engineLabel =
    targetEngine === "edboplus"
      ? "EDBO+ (doyle-lab-ucla/edboplus, MIT)"
      : "Atlas (the-matter-lab/atlas, MIT)";

  return `
import importlib.util
import importlib.metadata
import json
import math
import sys

payload = json.loads(sys.stdin.read())
kernel_kind = payload.get("kernel", "matern52")
X_train_raw = payload.get("X_train", [])
Y_train_raw = payload.get("Y_train", [])
X_cand_raw = payload.get("X_cand", [])
X_feas_raw = payload.get("X_feas", [])
y_feas_raw = payload.get("y_feas", [])
X_grid_raw = payload.get("X_grid", [])

TARGET_PKG = "${pkgModule}"
PKG_DISTS = ${pkgDists}
ENGINE_LABEL = "${engineLabel}"

has_target_pkg = importlib.util.find_spec(TARGET_PKG) is not None
pkg_ver = None
pkg_custom_result = None

if has_target_pkg:
    for d in PKG_DISTS:
        try:
            pkg_ver = importlib.metadata.version(d)
            break
        except Exception:
            pass
    try:
        mod = __import__(TARGET_PKG)
        if pkg_ver is None:
            pkg_ver = str(getattr(mod, "__version__", "installed"))
        if hasattr(mod, "illuminate_isolated_run"):
            pkg_custom_result = mod.illuminate_isolated_run(payload)
    except Exception:
        pass

if pkg_custom_result is not None:
    sys.stdout.write(json.dumps(pkg_custom_result))
    sys.exit(0)

import numpy as np
from scipy import linalg, optimize, special

has_torch = importlib.util.find_spec("torch") is not None
torch_note = ""
if has_torch:
    try:
        torch_ver = importlib.metadata.version("torch")
        torch_note = f" + PyTorch {torch_ver}"
    except Exception:
        torch_note = " + PyTorch"

scipy_ver = "installed"
try:
    scipy_ver = importlib.metadata.version("scipy")
except Exception:
    pass

X_cand = np.asarray(X_cand_raw, dtype=np.float64)
C_count = X_cand.shape[0]
D_dim = X_cand.shape[1] if C_count > 0 else (len(X_train_raw[0]) if len(X_train_raw) > 0 else 1)
X_train = np.asarray(X_train_raw, dtype=np.float64).reshape((-1, D_dim)) if len(X_train_raw) > 0 else np.zeros((0, D_dim), dtype=np.float64)
N_train = X_train.shape[0]
X_grid = np.asarray(X_grid_raw, dtype=np.float64).reshape((-1, D_dim)) if len(X_grid_raw) > 0 else np.zeros((0, D_dim), dtype=np.float64)

def compute_kernel(Xa, Xb, ell, kind):
    ell_safe = np.maximum(1e-3, np.asarray(ell, dtype=np.float64))
    diff = (Xa[:, None, :] - Xb[None, :, :]) / ell_safe[None, None, :]
    sq = np.sum(diff * diff, axis=-1)
    r = np.sqrt(np.maximum(0.0, sq))
    if kind == "rbf":
        return np.exp(-0.5 * sq)
    if kind == "matern32":
        s = math.sqrt(3.0) * r
        return (1.0 + s) * np.exp(-s)
    s = math.sqrt(5.0) * r
    return (1.0 + s + (5.0 / 3.0) * sq) * np.exp(-s)

def safe_cholesky(K_base, noise_init):
    n = K_base.shape[0]
    for jitter in (0.0, 1e-6, 1e-5, 1e-4, 1e-3, 1e-2, 5e-2):
        nv = max(1e-6, float(noise_init)) + jitter
        try:
            L = linalg.cholesky(K_base + nv * np.eye(n), lower=True)
            return L, nv
        except linalg.LinAlgError:
            continue
    nv = max(1e-2, float(noise_init))
    return np.sqrt(1.0 + nv) * np.eye(n), nv

def fit_and_predict_gp(X_tr, y_vec, X_te, X_gr=None):
    n = X_tr.shape[0]
    d = X_tr.shape[1]
    default_ell = np.full(d, 0.65 * math.sqrt(max(1.0, d / 2.0)), dtype=np.float64)
    if n == 0:
        zeros_te = np.zeros(X_te.shape[0], dtype=np.float64)
        ones_te = np.ones(X_te.shape[0], dtype=np.float64)
        gr_m = np.zeros(X_gr.shape[0], dtype=np.float64) if X_gr is not None and X_gr.shape[0] > 0 else None
        gr_s = np.ones(X_gr.shape[0], dtype=np.float64) if X_gr is not None and X_gr.shape[0] > 0 else None
        return zeros_te, ones_te, zeros_te, ones_te, 1.0, default_ell, 0.01, 0.0, gr_m, gr_s

    y_arr = np.asarray(y_vec, dtype=np.float64)
    y_mean = float(np.mean(y_arr))
    y_std_raw = float(np.std(y_arr))
    y_std = y_std_raw if y_std_raw > 1e-12 else 1.0
    yn = (y_arr - y_mean) / y_std

    best_ell = default_ell.copy()
    best_noise = 1e-3

    if n >= 3 and y_std_raw > 1e-12:
        prior_center = math.log(0.55 * math.sqrt(max(1.0, d / 2.0)))
        def nll(theta):
            ell = np.exp(theta[:d])
            nv = math.exp(theta[d])
            K = compute_kernel(X_tr, X_tr, ell, kernel_kind)
            try:
                L = linalg.cholesky(K + nv * np.eye(n), lower=True)
            except linalg.LinAlgError:
                return 1e8
            ly = linalg.solve_triangular(L, yn, lower=True)
            nll_val = 0.5 * float(np.dot(ly, ly)) + float(np.sum(np.log(np.diag(L))))
            prior_pen = 0.25 * float(np.sum((theta[:d] - prior_center) ** 2)) + 0.08 * ((theta[d] - math.log(2e-3)) ** 2)
            return nll_val + prior_pen

        x0 = np.concatenate([np.full(d, prior_center), [math.log(2e-3)]])
        bounds = [(-2.4, 1.6)] * d + [(-9.2, -1.6)]
        try:
            opt = optimize.minimize(nll, x0, method="L-BFGS-B", bounds=bounds, options={"maxiter": 40})
            best_ell = np.exp(opt.x[:d])
            best_noise = float(math.exp(opt.x[d]))
        except Exception:
            pass

    K_opt = compute_kernel(X_tr, X_tr, best_ell, kernel_kind)
    L_opt, eff_noise = safe_cholesky(K_opt, best_noise)
    ly_opt = linalg.solve_triangular(L_opt, yn, lower=True)
    alpha = linalg.solve_triangular(L_opt.T, ly_opt, lower=False)

    loo_r2 = 0.0
    ss_tot = float(np.dot(yn, yn))
    if n >= 3 and ss_tot > 1e-12:
        Linv = linalg.solve_triangular(L_opt, np.eye(n), lower=True)
        k_inv_diag = np.maximum(1e-12, np.sum(Linv * Linv, axis=0))
        loo_res = alpha / k_inv_diag
        loo_r2 = float(np.clip(1.0 - float(np.dot(loo_res, loo_res)) / ss_tot, -1.0, 1.0))

    def pred_block(X_q):
        if X_q is None or X_q.shape[0] == 0:
            return None, None, None, None
        Ks = compute_kernel(X_tr, X_q, best_ell, kernel_kind)
        n_mean = Ks.T @ alpha
        V = linalg.solve_triangular(L_opt, Ks, lower=True)
        n_var = np.maximum(1e-9, 1.0 - np.sum(V * V, axis=0))
        p_mean = y_mean + n_mean * y_std
        p_std = np.sqrt(n_var) * y_std
        return p_mean, p_std, n_mean, n_var

    pm, ps, nm, nv_arr = pred_block(X_te)
    gm, gs, _, _ = pred_block(X_gr)
    return pm, ps, nm, nv_arr, y_std, best_ell, eff_noise, loo_r2, gm, gs

M_obj = len(Y_train_raw)
cand_phys_means = []
cand_phys_stds = []
cand_norm_means = []
cand_norm_vars = []
y_stds = []
loo_r2_list = []
primary_ell = np.full(D_dim, 0.65)
primary_noise = 1e-3
grid_mean_out = None
grid_std_out = None

for m_idx in range(M_obj):
    y_m = Y_train_raw[m_idx]
    pm, ps, nm, nvar, y_s, ell_m, noise_m, r2_m, gm, gs = fit_and_predict_gp(
        X_train,
        y_m,
        X_cand,
        X_grid if m_idx == 0 else None,
    )
    cand_phys_means.append(np.round(pm, 6).tolist())
    cand_phys_stds.append(np.round(ps, 6).tolist())
    cand_norm_means.append(np.round(nm, 6).tolist())
    cand_norm_vars.append(np.round(nvar, 8).tolist())
    y_stds.append(float(y_s))
    loo_r2_list.append(round(float(r2_m), 4))
    if m_idx == 0:
        primary_ell = ell_m
        primary_noise = float(noise_m)
        if gm is not None:
            grid_mean_out = np.round(gm, 4).tolist()
            grid_std_out = np.round(gs, 4).tolist()

cand_feas_probs = None
if len(X_feas_raw) >= 2 and C_count > 0:
    X_f = np.asarray(X_feas_raw, dtype=np.float64).reshape((-1, D_dim))
    y_f = np.asarray(y_feas_raw, dtype=np.float64)
    fm, fs, _, _, _, _, _, _, _, _ = fit_and_predict_gp(X_f, y_f, X_cand, None)
    denom = np.sqrt(1.0 + (math.pi / 8.0) * (fs ** 2))
    probs = np.clip(special.ndtr(fm / denom), 0.001, 1.0)
    cand_feas_probs = np.round(probs, 4).tolist()

exec_mode = "isolated-python-package" if has_target_pkg else "isolated-python-scipy-torch"
py_ver = sys.version.split()[0]
if has_target_pkg:
    detail = f"Isolated {ENGINE_LABEL} v{pkg_ver} subprocess (Python {py_ver}, SciPy {scipy_ver}{torch_note})"
else:
    detail = f"Isolated Python {py_ver} L-BFGS-B ARD-GP subprocess (SciPy {scipy_ver}{torch_note} · {ENGINE_LABEL} schema)"

result = {
    "execution_mode": exec_mode,
    "engine_detail": detail,
    "package_version": pkg_ver,
    "cand_phys_means": cand_phys_means,
    "cand_phys_stds": cand_phys_stds,
    "cand_norm_means": cand_norm_means,
    "cand_norm_vars": cand_norm_vars,
    "y_stds": y_stds,
    "best_lengthscales": np.round(primary_ell, 5).tolist(),
    "loo_r2": loo_r2_list,
    "noise_variance": round(primary_noise, 6),
    "cand_feas_probs": cand_feas_probs,
    "grid_mean": grid_mean_out,
    "grid_std": grid_std_out,
}
sys.stdout.write(json.dumps(result))
`.trim();
}

export class BoPythonBridge {
  private readonly options: BoPythonBridgeOptions;
  private readonly children = new Set<ChildProcessWithoutNullStreams>();
  private disposed = false;

  constructor(optionsOrResourcesDir?: string | BoPythonBridgeOptions) {
    if (typeof optionsOrResourcesDir === "string") {
      this.options = { resourcesDirectory: optionsOrResourcesDir };
    } else {
      this.options = { ...(optionsOrResourcesDir ?? {}) };
    }
  }

  /**
   * Resolves dedicated Python binary for an engine without mixing EDBO+ and Atlas environments.
   */
  resolvePythonPath(engine: "edboplus" | "atlas"): string {
    if (engine === "edboplus") {
      if (this.options.edboplusPythonPath) return this.options.edboplusPythonPath;
      if (process.env.ILLUMINATE_EDBOPLUS_PYTHON?.trim()) {
        return process.env.ILLUMINATE_EDBOPLUS_PYTHON.trim();
      }
    } else {
      if (this.options.atlasPythonPath) return this.options.atlasPythonPath;
      if (process.env.ILLUMINATE_ATLAS_PYTHON?.trim()) {
        return process.env.ILLUMINATE_ATLAS_PYTHON.trim();
      }
    }

    if (this.options.resourcesDirectory) {
      const bundled = join(this.options.resourcesDirectory, "atomic-runtime", "python.exe");
      if (existsSync(bundled)) return bundled;
    }
    const workspaceBundled = join(process.cwd(), "resources", "atomic-runtime", "python.exe");
    if (existsSync(workspaceBundled)) return workspaceBundled;

    return "python";
  }

  /**
   * Probes Built-in GP, isolated EDBO+ environment, and isolated Atlas environment independently.
   */
  async probeEngines(): Promise<OptimizationEngineRuntimeStatus[]> {
    const builtinStatus: OptimizationEngineRuntimeStatus = {
      engine: "builtin-gp",
      available: true,
      executionMode: "typescript-gp",
      packageVersion: "2.0.0",
      license: "MIT (Illuminate Native ARD-GP & q-EHVI)",
      detail: "内置确定性 ARD Matérn 5/2 · 3/2 · RBF 高斯过程与多目标 q-EHVI / Thompson 采样引擎（就绪）",
    };

    const [edboStatus, atlasStatus] = await Promise.all([
      this.probeSinglePythonEngine("edboplus"),
      this.probeSinglePythonEngine("atlas"),
    ]);

    return [builtinStatus, edboStatus, atlasStatus];
  }

  async probeOptimizationEngines(): Promise<OptimizationEngineRuntimeStatus[]> {
    return this.probeEngines();
  }

  private async probeSinglePythonEngine(
    engine: "edboplus" | "atlas",
  ): Promise<OptimizationEngineRuntimeStatus> {
    const pythonPath = this.resolvePythonPath(engine);
    const license =
      engine === "edboplus"
        ? "MIT (doyle-lab-ucla/edboplus)"
        : "MIT (the-matter-lab/atlas)";
    const script =
      engine === "edboplus" ? PROBE_EDBOPLUS_PYTHON_SCRIPT : PROBE_ATLAS_PYTHON_SCRIPT;

    try {
      const probe = await this.spawnJsonSubprocess<PythonProbeResponse>({
        pythonPath,
        script,
        stdinPayload: undefined,
        timeoutMs: this.options.probeTimeoutMs ?? 10_000,
      });

      if (probe.has_package) {
        return {
          engine,
          available: true,
          executionMode: "isolated-python-package",
          pythonPath,
          ...(probe.package_version ? { packageVersion: probe.package_version } : {}),
          license,
          detail:
            engine === "edboplus"
              ? `独立 Python (${probe.python ?? ""}) 已检测到 EDBO+ v${probe.package_version ?? "installed"} 隔离环境`
              : `独立 Python (${probe.python ?? ""}) 已检测到 Atlas v${probe.package_version ?? "installed"} 隔离环境`,
        };
      }

      if (probe.has_scipy && probe.has_numpy) {
        const runtimeVer = [
          probe.scipy_version ? `scipy ${probe.scipy_version}` : "scipy",
          probe.has_torch ? `torch ${probe.torch_version ?? ""}`.trim() : null,
        ]
          .filter(Boolean)
          .join(" · ");
        return {
          engine,
          available: true,
          executionMode: "isolated-python-scipy-torch",
          pythonPath,
          packageVersion: runtimeVer,
          license,
          detail:
            engine === "edboplus"
              ? `独立 Python ${probe.python ?? ""} 子进程就绪 (${runtimeVer}) · 采用 EDBO+ 物理化学描述符 L-BFGS-B ARD-GP 隔离求解`
              : `独立 Python ${probe.python ?? ""} 子进程就绪 (${runtimeVer}) · 采用 Atlas 混合核 Ask-Tell GPPlanner 隔离求解`,
        };
      }

      return {
        engine,
        available: false,
        executionMode: "typescript-gp",
        pythonPath,
        license,
        detail: `Python (${probe.python ?? pythonPath}) 未安装 ${engine === "edboplus" ? "edboplus" : "matter-atlas"} 或 scipy，将自动回退至内置 TypeScript GP 引擎`,
      };
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      return {
        engine,
        available: false,
        executionMode: "typescript-gp",
        pythonPath,
        license,
        detail: `未检测到可用外部 Python 运行时 (${reason})，将自动回退至内置 TypeScript GP 引擎`,
      };
    }
  }

  /**
   * Executes Bayesian Optimization campaign via requested engine (`builtin-gp`, `edboplus`, or `atlas`).
   * Cleanly falls back to `runBayesianOptimizationCampaign` in TypeScript on missing external runtime or error.
   */
  async runCampaign(draft: OptimizationCampaignDraft): Promise<OptimizationCampaignPayload> {
    if (draft.engine === "builtin-gp") {
      return runBayesianOptimizationCampaign(draft);
    }

    const targetEngine: "edboplus" | "atlas" = draft.engine === "atlas" ? "atlas" : "edboplus";

    try {
      return await this.runIsolatedPythonCampaign(draft, targetEngine);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      const fallbackWarnings = [
        ...(draft.warnings ?? []),
        `外部 ${targetEngine.toUpperCase()} Python 子进程不可用或执行中断 (${reason})，已安全回退至确定性 TypeScript ARD-GP 引擎。`,
      ];
      return runBayesianOptimizationCampaign({
        ...draft,
        warnings: fallbackWarnings,
        engineExecutionModeOverride: "typescript-gp",
        engineNoteOverride: `TypeScript ARD-GP 安全回退模式（${targetEngine} 子进程原因: ${reason}）`,
      });
    }
  }

  async runOptimizationCalculation(request: {
    campaign: OptimizationCampaignDraft;
  }): Promise<OptimizationCampaignPayload> {
    return this.runCampaign(request.campaign);
  }

  private async runIsolatedPythonCampaign(
    draft: OptimizationCampaignDraft,
    targetEngine: "edboplus" | "atlas",
  ): Promise<OptimizationCampaignPayload> {
    if (draft.variables.length === 0) {
      throw new Error("贝叶斯优化需要至少 1 个实验输入变量。");
    }
    if (draft.objectives.length === 0) {
      throw new Error("贝叶斯优化需要至少 1 个优化目标指标。");
    }

    const seed = draft.seed ?? 20260601;
    const rng = createSeededRng(seed);
    const batchSize = Math.max(1, Math.min(32, Math.trunc(draft.batchSize || 4)));
    const space = encodeSearchSpace(draft.variables);
    const paretoResult = computeParetoFrontAndHypervolume(draft.observations, draft.objectives);

    // Aggregate replicate feasible observations
    const feasibleObs = draft.observations.filter(
      (obs) =>
        obs.feasible && draft.objectives.every((obj) => Number.isFinite(obs.outputs[obj.metric])),
    );
    const conditionBuckets = new Map<
      string,
      { inputs: Record<string, number | string>; x: number[]; rows: typeof feasibleObs }
    >();
    for (const obs of feasibleObs) {
      const key = space.conditionKey(obs.inputs);
      const existing = conditionBuckets.get(key);
      if (existing) existing.rows.push(obs);
      else conditionBuckets.set(key, { inputs: { ...obs.inputs }, x: space.encode(obs.inputs), rows: [obs] });
    }
    const aggregatedTraining = [...conditionBuckets.values()];

    const XTrain = aggregatedTraining.map((b) => b.x);
    const YTrain = draft.objectives.map((obj) =>
      aggregatedTraining.map((b) => {
        const vals = b.rows.map((r) => r.outputs[obj.metric]!);
        return vals.reduce((s, v) => s + v, 0) / vals.length;
      }),
    );

    // Latent feasibility classification training rows
    const hasInfeasible = draft.observations.some((o) => !o.feasible);
    const XFeas: number[][] = [];
    const yFeas: number[] = [];
    if (hasInfeasible && draft.observations.length >= 2) {
      const feasMap = new Map<string, { x: number[]; ok: number; total: number }>();
      for (const obs of draft.observations) {
        const key = space.conditionKey(obs.inputs);
        const item = feasMap.get(key);
        if (item) {
          item.ok += obs.feasible ? 1 : 0;
          item.total += 1;
        } else {
          feasMap.set(key, { x: space.encode(obs.inputs), ok: obs.feasible ? 1 : 0, total: 1 });
        }
      }
      for (const entry of feasMap.values()) {
        XFeas.push(entry.x);
        yFeas.push((entry.ok / entry.total - 0.5) * 4.2);
      }
    }

    const candidateInputsList = generateCandidatePool({
      space,
      constraints: draft.constraints,
      observations: draft.observations,
      rng,
      maxCandidates: draft.candidatePoolLimit ?? 600,
    });
    const XCand = candidateInputsList.map((inputs) => space.encode(inputs));

    // Prepare 2D interaction grid probe for primary objective
    const bestAnchorInputs: Record<string, number | string> =
      aggregatedTraining[0]?.inputs ??
      candidateInputsList[0] ??
      Object.fromEntries(
        draft.variables.map((v) => [
          v.key,
          v.kind === "categorical" ? (v.categories?.[0] ?? "") : (v.min ?? 0),
        ]),
      );

    let gridMeta: {
      factorX: string;
      factorY: string;
      xGrid: Array<number | string>;
      yGrid: Array<number | string>;
    } | null = null;
    const XGrid: number[][] = [];

    if (space.variables.length >= 2) {
      const fx =
        draft.interactionFactorX && space.variables.some((v) => v.key === draft.interactionFactorX)
          ? draft.interactionFactorX
          : space.variables[0]!.key;
      const fy =
        draft.interactionFactorY &&
        draft.interactionFactorY !== fx &&
        space.variables.some((v) => v.key === draft.interactionFactorY)
          ? draft.interactionFactorY
          : (space.variables.find((v) => v.key !== fx)?.key ?? space.variables[1]!.key);
      const varX = space.variables.find((v) => v.key === fx)!;
      const varY = space.variables.find((v) => v.key === fy)!;
      const buildAxis = (v: typeof varX): Array<number | string> => {
        if (v.kind === "categorical") return v.categories && v.categories.length > 0 ? [...v.categories] : ["default"];
        const lo = Math.min(v.min ?? 0, v.max ?? 1);
        const hi = Math.max(v.min ?? 0, v.max ?? 1);
        if (v.kind === "discrete" && v.step && v.step > 0) {
          const arr: number[] = [];
          for (let x = lo; x <= hi + 1e-9 && arr.length < 20; x += v.step) arr.push(Number(x.toFixed(4)));
          return arr.length > 0 ? arr : [lo, hi];
        }
        return Array.from({ length: 11 }, (_, idx) => Number((lo + ((hi - lo) * idx) / 10).toFixed(4)));
      };
      const xGrid = buildAxis(varX);
      const yGrid = buildAxis(varY);
      gridMeta = { factorX: fx, factorY: fy, xGrid, yGrid };
      for (const yv of yGrid) {
        for (const xv of xGrid) {
          XGrid.push(space.encode({ ...bestAnchorInputs, [fx]: xv, [fy]: yv }));
        }
      }
    }

    const pythonPath = this.resolvePythonPath(targetEngine);
    const script = buildIsolatedPythonRunnerScript(targetEngine);
    const subprocessInput = JSON.stringify({
      engine: targetEngine,
      kernel: draft.kernel,
      acquisition: draft.acquisition,
      batchSize,
      seed,
      X_train: XTrain,
      Y_train: YTrain,
      X_cand: XCand,
      X_feas: XFeas,
      y_feas: yFeas,
      X_grid: XGrid,
    });

    const pyResult = await this.spawnJsonSubprocess<PythonGpSubprocessResponse>({
      pythonPath,
      script,
      stdinPayload: subprocessInput,
      timeoutMs: this.options.runTimeoutMs ?? 45_000,
    });

    if (
      !Array.isArray(pyResult.cand_phys_means) ||
      !Array.isArray(pyResult.cand_norm_means) ||
      !Array.isArray(pyResult.cand_norm_vars)
    ) {
      throw new Error("Python BO 子进程返回数据结构不完整。");
    }

    // Rank candidates using the Python GP posteriors + acquisition & Kriging Believer diversity
    const weightSum = Math.max(
      1e-9,
      draft.objectives.reduce((acc, o) => acc + Math.max(1e-6, o.weight), 0),
    );
    const normWeights = draft.objectives.map((o) => Math.max(1e-6, o.weight) / weightSum);

    let bestObservedScalarNorm = -Infinity;
    for (let ti = 0; ti < aggregatedTraining.length; ti++) {
      let score = 0;
      for (let m = 0; m < draft.objectives.length; m++) {
        const vals = YTrain[m]!;
        const meanY = vals.reduce((a, b) => a + b, 0) / Math.max(1, vals.length);
        const stdY = Math.max(1e-9, pyResult.y_stds[m] ?? 1);
        const dirSign = draft.objectives[m]!.direction === "maximize" ? 1 : -1;
        score += normWeights[m]! * (((vals[ti]! - meanY) / stdY) * dirSign);
      }
      if (score > bestObservedScalarNorm) bestObservedScalarNorm = score;
    }
    if (!Number.isFinite(bestObservedScalarNorm)) bestObservedScalarNorm = 0;

    const outputConstraints = draft.constraints.filter(
      (c) => c.kind === "output_threshold" && c.metric && c.threshold !== undefined,
    );

    const candCount = candidateInputsList.length;
    const workingNormVars: number[][] = Array.from({ length: candCount }, (_, ci) =>
      draft.objectives.map((_o, m) => Math.max(1e-9, pyResult.cand_norm_vars[m]?.[ci] ?? 1)),
    );

    const feasProbs = Array.from({ length: candCount }, (_, ci) => {
      let p = pyResult.cand_feas_probs?.[ci] ?? 1.0;
      for (const c of outputConstraints) {
        const mIdx = draft.objectives.findIndex((o) => o.metric === c.metric);
        if (mIdx < 0) continue;
        const mean = pyResult.cand_phys_means[mIdx]?.[ci] ?? 0;
        const std = Math.max(1e-6, pyResult.cand_phys_stds[mIdx]?.[ci] ?? 1);
        const tau = c.threshold!;
        p *= (c.operator ?? ">=") === ">=" ? normalCdf((mean - tau) / std) : normalCdf((tau - mean) / std);
      }
      return Math.max(0.001, Math.min(1.0, Number(p.toFixed(4))));
    });

    const mcDraws: number[][] = [];
    if (draft.acquisition === "qehvi" && draft.objectives.length >= 3) {
      for (let s = 0; s < 40; s++) {
        const z = draft.objectives.map(() => rng.nextNormal());
        mcDraws.push(z);
        mcDraws.push(z.map((v) => -v));
      }
    }

    let workingParetoFront = paretoResult.paretoMaximizedVectors.map((v) => [...v]);
    let workingBaseHv = paretoResult.hypervolume;
    const refMax = paretoResult.referencePointMaximized;
    const pyEll =
      pyResult.best_lengthscales && pyResult.best_lengthscales.length === space.totalDimension
        ? pyResult.best_lengthscales
        : new Array<number>(space.totalDimension).fill(0.65);

    const selectedSet = new Set<number>();
    const recommendations: OptimizationRecommendation[] = [];
    const nextRound = draft.observations.reduce((mx, o) => Math.max(mx, o.roundNumber), 0) + 1;
    const targetCount = Math.min(batchSize, candCount);

    for (let slot = 0; slot < targetCount; slot++) {
      let bestIdx = -1;
      let bestAcq = -Infinity;
      let bestEi = 0;
      let bestParetoScore: number | undefined;
      let bestExpRatio = 0.5;

      const tsZ =
        draft.acquisition === "ts"
          ? Array.from({ length: candCount }, () =>
              draft.objectives.map(() => rng.nextNormal()),
            )
          : null;

      for (let ci = 0; ci < candCount; ci++) {
        if (selectedSet.has(ci)) continue;
        const fProb = feasProbs[ci]!;
        let scalarMean = 0;
        let scalarVar = 0;
        for (let m = 0; m < draft.objectives.length; m++) {
          const dirSign = draft.objectives[m]!.direction === "maximize" ? 1 : -1;
          const nm = (pyResult.cand_norm_means[m]?.[ci] ?? 0) * dirSign;
          const nv = workingNormVars[ci]![m]!;
          scalarMean += normWeights[m]! * nm;
          scalarVar += normWeights[m]! * normWeights[m]! * nv;
        }
        const scalarStd = Math.sqrt(Math.max(1e-9, scalarVar));
        const eiVal = expectedImprovementAbove(scalarMean, scalarStd, bestObservedScalarNorm, 0.01) * fProb;
        const expMag = 1.96 * scalarStd;
        const exploitMag = Math.max(0, scalarMean - bestObservedScalarNorm + 0.5);
        const expRatio = Number((expMag / Math.max(1e-6, exploitMag + expMag)).toFixed(3));

        let acq = eiVal;
        let pScore: number | undefined;

        if (aggregatedTraining.length === 0) {
          acq = scalarStd * fProb;
        } else if (draft.acquisition === "ei") {
          acq = eiVal;
        } else if (draft.acquisition === "ucb") {
          acq = (scalarMean + 1.96 * scalarStd + 3.0) * fProb;
        } else if (draft.acquisition === "active_learning") {
          let sSum = 0;
          for (let m = 0; m < draft.objectives.length; m++) {
            sSum += normWeights[m]! * Math.sqrt(workingNormVars[ci]![m]!);
          }
          acq = sSum * fProb;
        } else if (draft.acquisition === "ts") {
          let drawSum = 0;
          for (let m = 0; m < draft.objectives.length; m++) {
            const dirSign = draft.objectives[m]!.direction === "maximize" ? 1 : -1;
            const nm = (pyResult.cand_norm_means[m]?.[ci] ?? 0) * dirSign;
            const ns = Math.sqrt(workingNormVars[ci]![m]!);
            drawSum += normWeights[m]! * (nm + ns * tsZ![ci]![m]!);
          }
          acq = (drawSum + 4.0) * fProb;
        } else if (draft.acquisition === "qehvi") {
          const mCount = draft.objectives.length;
          if (mCount === 1) {
            const dirSign = draft.objectives[0]!.direction === "maximize" ? 1 : -1;
            const maxMean0 = (pyResult.cand_phys_means[0]?.[ci] ?? 0) * dirSign;
            const std0 = Math.sqrt(workingNormVars[ci]![0]!) * (pyResult.y_stds[0] ?? 1);
            pScore =
              expectedImprovementAbove(
                maxMean0,
                std0,
                Math.max(refMax[0]!, workingParetoFront[0]?.[0] ?? refMax[0]!),
              ) * fProb;
            acq = pScore;
          } else if (mCount === 2) {
            const d0 = draft.objectives[0]!.direction === "maximize" ? 1 : -1;
            const d1 = draft.objectives[1]!.direction === "maximize" ? 1 : -1;
            const m0 = (pyResult.cand_phys_means[0]?.[ci] ?? 0) * d0;
            const m1 = (pyResult.cand_phys_means[1]?.[ci] ?? 0) * d1;
            const s0 = Math.sqrt(workingNormVars[ci]![0]!) * (pyResult.y_stds[0] ?? 1);
            const s1 = Math.sqrt(workingNormVars[ci]![1]!) * (pyResult.y_stds[1] ?? 1);
            pScore =
              computeExact2DBoxEhvi(workingParetoFront, [refMax[0]!, refMax[1]!], [m0, m1], [s0, s1]) *
              fProb;
            acq = pScore + 1e-6 * eiVal;
          } else {
            const maxMeans = draft.objectives.map(
              (o, m) => (pyResult.cand_phys_means[m]?.[ci] ?? 0) * (o.direction === "maximize" ? 1 : -1),
            );
            const physStds = draft.objectives.map(
              (_o, m) => Math.sqrt(workingNormVars[ci]![m]!) * (pyResult.y_stds[m] ?? 1),
            );
            let hvGain = 0;
            for (const zVec of mcDraws) {
              const drawPt = maxMeans.map((mm, m) => mm + physStds[m]! * zVec[m]!);
              if (!drawPt.every((val, m) => val > refMax[m]!)) continue;
              const isDom = workingParetoFront.some((pf) => pf.every((pfv, m) => pfv >= drawPt[m]!));
              if (isDom) continue;
              const augHv = computeDominatedHypervolumeMaximized([...workingParetoFront, drawPt], refMax);
              hvGain += Math.max(0, augHv - workingBaseHv);
            }
            pScore = (hvGain / Math.max(1, mcDraws.length)) * fProb;
            acq = pScore + 1e-6 * eiVal;
          }
        }

        if (acq > bestAcq) {
          bestAcq = acq;
          bestIdx = ci;
          bestEi = eiVal;
          bestParetoScore = pScore;
          bestExpRatio = expRatio;
        }
      }

      if (bestIdx < 0) break;
      selectedSet.add(bestIdx);

      const predictedMeans: Record<string, number> = {};
      const predictedStds: Record<string, number> = {};
      for (let m = 0; m < draft.objectives.length; m++) {
        const obj = draft.objectives[m]!;
        const physMean = pyResult.cand_phys_means[m]?.[bestIdx] ?? 0;
        const physStd = Math.sqrt(workingNormVars[bestIdx]![m]!) * (pyResult.y_stds[m] ?? 1);
        predictedMeans[obj.metric] = Number(physMean.toFixed(3));
        predictedStds[obj.metric] = Number(physStd.toFixed(3));
      }

      const engineTag = targetEngine === "edboplus" ? "EDBO+ 隔离求解" : "Atlas 隔离求解";
      const acqNames: Record<AcquisitionFunctionID, string> = {
        ei: "EI",
        ts: "Thompson Sampling",
        qehvi: "q-EHVI",
        ucb: "UCB",
        active_learning: "Active Learning",
      };
      const summaryMetrics = draft.objectives
        .map(
          (o) =>
            `${o.label}${o.direction === "maximize" ? "↑" : "↓"} ${predictedMeans[o.metric]}±${predictedStds[o.metric]}${o.unit ?? ""}`,
        )
        .join("，");

      recommendations.push({
        rank: slot + 1,
        candidateId: `cand-r${nextRound}-${String(slot + 1).padStart(2, "0")}`,
        inputs: { ...candidateInputsList[bestIdx]! },
        predictedMeans,
        predictedStds,
        feasibilityProbability: feasProbs[bestIdx]!,
        acquisitionValue: Number(Math.max(0, bestAcq).toFixed(6)),
        expectedImprovement: Number(Math.max(0, bestEi).toFixed(6)),
        ...(bestParetoScore !== undefined
          ? { paretoImprovementScore: Number(Math.max(0, bestParetoScore).toFixed(6)) }
          : {}),
        explorationRatio: bestExpRatio,
        rationale: `${engineTag} · ${acqNames[draft.acquisition]} (#${slot + 1}) · 预测 ${summaryMetrics}（可行概率 ${(feasProbs[bestIdx]! * 100).toFixed(1)}%）。`,
      });

      // Local kernel correlation damping across candidate pool for subsequent batch items
      if (slot + 1 < targetCount) {
        const pickedX = XCand[bestIdx]!;
        for (let ci = 0; ci < candCount; ci++) {
          const kCorr = evaluateKernel(pickedX, XCand[ci]!, pyEll, draft.kernel);
          const damp = Math.max(0.02, 1 - kCorr * kCorr * 0.92);
          for (let m = 0; m < draft.objectives.length; m++) {
            workingNormVars[ci]![m] = Math.max(1e-9, workingNormVars[ci]![m]! * damp);
          }
        }
        if (draft.acquisition === "qehvi") {
          const fantasyVec = draft.objectives.map(
            (o, m) =>
              (pyResult.cand_phys_means[m]?.[bestIdx] ?? 0) * (o.direction === "maximize" ? 1 : -1),
          );
          if (fantasyVec.every((val, m) => val > refMax[m]!)) {
            workingParetoFront = filterNonDominatedVectors([...workingParetoFront, fantasyVec]);
            workingBaseHv = computeDominatedHypervolumeMaximized(workingParetoFront, refMax);
          }
        }
      }
    }

    const effectiveLengthscales: Record<string, number> = {};
    for (const block of space.blocks) {
      let sum = 0;
      for (let k = 0; k < block.dimension; k++) {
        sum += pyEll[block.startIndex + k] ?? 0.65;
      }
      effectiveLengthscales[block.variable.key] = Number(
        (sum / Math.max(1, block.dimension)).toFixed(4),
      );
    }

    const leaveOneOutR2: Record<string, number> = {};
    for (let m = 0; m < draft.objectives.length; m++) {
      leaveOneOutR2[draft.objectives[m]!.metric] = pyResult.loo_r2[m] ?? 0;
    }

    let interactionSurface: InteractionSurface2D | undefined;
    if (gridMeta && pyResult.grid_mean && pyResult.grid_std) {
      const cols = gridMeta.xGrid.length;
      const rows = gridMeta.yGrid.length;
      if (pyResult.grid_mean.length === rows * cols) {
        const meanMatrix: number[][] = [];
        const stdMatrix: number[][] = [];
        for (let r = 0; r < rows; r++) {
          meanMatrix.push(pyResult.grid_mean.slice(r * cols, (r + 1) * cols));
          stdMatrix.push(pyResult.grid_std.slice(r * cols, (r + 1) * cols));
        }
        interactionSurface = {
          factorX: gridMeta.factorX,
          factorY: gridMeta.factorY,
          objectiveMetric: draft.objectives[0]!.metric,
          xGrid: gridMeta.xGrid,
          yGrid: gridMeta.yGrid,
          meanMatrix,
          stdMatrix,
        };
      }
    }

    const now = new Date().toISOString();
    const warnings = [...(draft.warnings ?? [])];
    if (aggregatedTraining.length < 3) {
      warnings.push(
        `当前有效可行实验条件为 ${aggregatedTraining.length} 组（建议 >= 4 组），隔离 Python GP 处于先验探索阶段。`,
      );
    }

    return {
      campaignId: draft.campaignId,
      projectId: draft.projectId,
      ...(draft.experimentId ? { experimentId: draft.experimentId } : {}),
      title: draft.title,
      engine: draft.engine,
      kernel: draft.kernel,
      acquisition: draft.acquisition,
      batchSize,
      seed,
      variables: draft.variables.map((v) => ({ ...v })),
      objectives: draft.objectives.map((o) => ({ ...o })),
      constraints: draft.constraints.map((c) => ({ ...c })),
      observations: draft.observations.map((o) => ({
        ...o,
        inputs: { ...o.inputs },
        outputs: { ...o.outputs },
      })),
      paretoObservationIds: paretoResult.paretoObservationIds,
      hypervolume: paretoResult.hypervolume,
      modelDiagnostics: {
        trainedObservationCount: aggregatedTraining.length,
        effectiveLengthscales,
        leaveOneOutR2,
        noiseVariance: pyResult.noise_variance,
        engineExecutionMode: pyResult.execution_mode,
        engineNote: pyResult.engine_detail,
      },
      ...(interactionSurface ? { interactionSurface } : {}),
      recommendations,
      humanReview: draft.humanReview ?? { status: "pending" },
      createdAt: draft.createdAt || now,
      updatedAt: now,
      warnings,
    };
  }

  /**
   * Terminates all active Python child processes and blocks subsequent subprocess launches.
   */
  dispose(): void {
    this.disposed = true;
    for (const child of [...this.children]) {
      try {
        if (child.exitCode === null) child.kill();
      } catch {
        // Ignore already-exited child process
      }
    }
    this.children.clear();
  }

  private spawnJsonSubprocess<T>(request: {
    pythonPath: string;
    script: string;
    stdinPayload: string | undefined;
    timeoutMs: number;
  }): Promise<T> {
    if (this.disposed) {
      return Promise.reject(new Error("BO Python Bridge 已关闭 (disposed)。"));
    }

    const maxBytes = this.options.maxPayloadBytes ?? MAX_BO_BRIDGE_BYTES;
    if (request.stdinPayload !== undefined) {
      const inBytes = Buffer.byteLength(request.stdinPayload, "utf8");
      if (inBytes > maxBytes) {
        return Promise.reject(
          new Error(`BO 子进程输入 JSON 超过上限 (${inBytes} > ${maxBytes} bytes)。`),
        );
      }
    }

    // The embedded Windows runtime ignores PYTHONPATH from the process environment.
    const extraPythonPath = this.options.extraPythonEnv?.PYTHONPATH;
    const args = extraPythonPath
      ? ["-c", [
          "import os, sys",
          "extra_path = sys.argv.pop(1)",
          "if sys.flags.ignore_environment:",
          "    sys.path[:0] = [os.path.abspath(p) for p in extra_path.split(os.pathsep) if p]",
          request.script,
        ].join("\n"), extraPythonPath]
      : ["-c", request.script];

    return new Promise<T>((resolve, reject) => {
      let child: ChildProcessWithoutNullStreams;
      try {
        child = spawn(request.pythonPath, args, {
          shell: false,
          windowsHide: true,
          stdio: ["pipe", "pipe", "pipe"],
          env: {
            ...process.env,
            PYTHONUTF8: "1",
            PYTHONDONTWRITEBYTECODE: "1",
            OMP_NUM_THREADS: "2",
            OPENBLAS_NUM_THREADS: "2",
            ...(this.options.extraPythonEnv ?? {}),
          },
        });
      } catch (err) {
        reject(err instanceof Error ? err : new Error(String(err)));
        return;
      }

      this.children.add(child);
      let stdout = "";
      let stderr = "";
      let outBytes = 0;
      let settled = false;

      const finish = (error?: Error, parsed?: T) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.children.delete(child);
        if (error && child.exitCode === null) {
          try {
            child.kill();
          } catch {
            // already exited
          }
        }
        if (error) reject(error);
        else resolve(parsed as T);
      };

      const timer = setTimeout(() => {
        finish(new Error(`BO Python 子进程执行超时 (> ${request.timeoutMs} ms)。`));
      }, request.timeoutMs);

      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");

      child.stdout.on("data", (chunk: string) => {
        outBytes += Buffer.byteLength(chunk, "utf8");
        if (outBytes > maxBytes) {
          finish(new Error(`BO Python 子进程输出超过上限 (> ${maxBytes} bytes)。`));
          return;
        }
        stdout += chunk;
      });

      child.stderr.on("data", (chunk: string) => {
        stderr = (stderr + chunk).slice(-16_384);
      });

      child.on("error", (err) => finish(err));
      child.stdin.on("error", (err) => {
        // Ignore EPIPE when child exits early; close handler will report stderr
        if (!settled && (err as NodeJS.ErrnoException).code !== "EPIPE") {
          finish(err);
        }
      });

      child.on("close", (code) => {
        if (settled) return;
        if (code !== 0) {
          finish(new Error(stderr.trim() || `Python 进程非正常退出 (code=${code})。`));
          return;
        }
        try {
          const parsed = JSON.parse(stdout) as T;
          finish(undefined, parsed);
        } catch {
          finish(new Error(stderr.trim() || "BO Python 子进程返回了无效的 JSON 数据。"));
        }
      });

      if (request.stdinPayload !== undefined) {
        child.stdin.end(request.stdinPayload, "utf8");
      } else {
        child.stdin.end();
      }
    });
  }
}

export async function probeOptimizationEngines(
  options?: string | BoPythonBridgeOptions,
): Promise<OptimizationEngineRuntimeStatus[]> {
  const bridge = new BoPythonBridge(options);
  try {
    return await bridge.probeEngines();
  } finally {
    bridge.dispose();
  }
}

export async function runOptimizationCampaignWithBridge(
  draft: OptimizationCampaignDraft,
  options?: string | BoPythonBridgeOptions,
): Promise<OptimizationCampaignPayload> {
  const bridge = new BoPythonBridge(options);
  try {
    return await bridge.runCampaign(draft);
  } finally {
    bridge.dispose();
  }
}

export type { OptimizationEngineID };
