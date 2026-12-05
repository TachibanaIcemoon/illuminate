import { Icon } from "./Icon";

export type AppNotice = {
  kind: "success" | "error" | "progress";
  message: string;
};

export function StatusRegion({
  notice,
  onDismiss,
}: {
  notice?: AppNotice;
  onDismiss: () => void;
}) {
  if (!notice) return <div className="status-region-placeholder" />;

  return (
    <div
      className="status-region"
      data-kind={notice.kind}
      role={notice.kind === "error" ? "alert" : "status"}
      aria-live={notice.kind === "error" ? "assertive" : "polite"}
    >
      <span className="status-region-icon">
        <Icon
          name={
            notice.kind === "error"
              ? "warning"
              : notice.kind === "progress"
                ? "refresh"
                : "check"
          }
          size={16}
        />
      </span>
      <span>{notice.message}</span>
      {notice.kind !== "progress" && (
        <button onClick={onDismiss} type="button">
          <Icon name="close" size={14} />
          <span className="sr-only">关闭通知</span>
        </button>
      )}
    </div>
  );
}
