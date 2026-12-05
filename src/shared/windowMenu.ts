export const windowMenuLabels = {
  file: "文件",
  edit: "编辑",
  view: "视图",
  help: "帮助",
} as const;

export interface WindowMenuRequest {
  section: keyof typeof windowMenuLabels;
  x: number;
  y: number;
}
