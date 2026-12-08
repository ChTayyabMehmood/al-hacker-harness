export function StatusBadge({ status }: { status: string }) {
  const s = status.toLowerCase();
  let cls = "border-[#2b2b33] text-[#94908a] bg-[#202027]";
  let dot = "bg-[#94908a]";

  if (
    s === "completed" ||
    s === "active" ||
    s === "approved" ||
    s === "connected" ||
    s === "ready" ||
    s === "mcp_initialized"
  ) {
    cls = "border-[#8fbf9f]/35 text-[#8fbf9f] bg-[#8fbf9f]/10";
    dot = "bg-[#8fbf9f]";
  } else if (
    s === "running" ||
    s === "queued" ||
    s === "waiting_approval" ||
    s === "paused" ||
    s === "partially_completed" ||
    s === "connecting" ||
    s === "ws_connected" ||
    s === "reconnecting"
  ) {
    cls = "border-[#d9b26a]/35 text-[#d9b26a] bg-[#d9b26a]/10";
    dot = "bg-[#d9b26a]";
  } else if (
    s === "failed" ||
    s === "cancelled" ||
    s === "interrupted" ||
    s === "denied" ||
    s === "auth_failed" ||
    s === "connection_failed"
  ) {
    cls = "border-[#d97a7a]/35 text-[#d97a7a] bg-[#d97a7a]/10";
    dot = "bg-[#d97a7a]";
  }

  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 font-mono text-[11px] ${cls}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${dot}`} />
      <span>{status}</span>
    </span>
  );
}

export function EngineBadge({ engine }: { engine: "alhacker" | "opencode" | "auto" }) {
  if (engine === "opencode") {
    return (
      <span className="inline-flex items-center rounded border border-[#7d9bb5]/35 bg-[#7d9bb5]/10 px-1.5 py-0.5 font-mono text-[11px] text-[#7d9bb5]">
        Smart Agent
      </span>
    );
  }
  if (engine === "alhacker") {
    return (
      <span className="inline-flex items-center rounded border border-[#d9a05b]/35 bg-[#d9a05b]/10 px-1.5 py-0.5 font-mono text-[11px] text-[#d9a05b]">
        ✻ ALHACKER
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded border border-[#2b2b33] bg-[#202027] px-1.5 py-0.5 font-mono text-[11px] text-[#94908a]">
      Auto
    </span>
  );
}
