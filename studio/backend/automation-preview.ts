export interface AutomationPreviewResult {
  valid: boolean;
  error?: string;
  useNaturalField: boolean;
  definition: {
    name: string;
    project?: string;
    trigger:
      | { kind: "schedule"; expression: string; timezone: string }
      | { kind: "file"; path: string; event: "created" | "changed" | "deleted" }
      | { kind: "condition"; path: string; state: "exists" | "missing" | "nonempty" }
      | { kind: "application"; event: string }
      | { kind: "webhook" };
    steps: string[];
    maxRuns: number;
    notify: boolean;
    rememberResult: boolean;
  };
  humanSummary: string;
}

const UNITS: Record<string, string> = {
  second: "s",
  seconds: "s",
  minute: "m",
  minutes: "m",
  hour: "h",
  hours: "h",
  day: "d",
  days: "d",
};

const WEEKDAYS: Record<string, number> = {
  sunday: 0,
  monday: 1,
  tuesday: 2,
  wednesday: 3,
  thursday: 4,
  friday: 5,
  saturday: 6,
};

export function previewNaturalAutomation(input: {
  request: string;
  project?: string;
  timezone?: string;
  name?: string;
  maxRuns?: number;
  notify?: boolean;
  rememberResult?: boolean;
}): AutomationPreviewResult {
  const text = input.request.trim();
  const timezone = input.timezone?.trim() || "UTC";
  const maxRuns = input.maxRuns ?? 100;
  const notify = input.notify ?? true;
  const rememberResult = input.rememberResult ?? false;

  if (!text) {
    return {
      valid: false,
      error: "Enter a natural-language automation description.",
      useNaturalField: false,
      definition: {
        name: "Invalid",
        project: input.project,
        trigger: { kind: "schedule", expression: "every:1h", timezone },
        steps: [""],
        maxRuns,
        notify,
        rememberResult,
      },
      humanSummary: "",
    };
  }

  // 1. Direct harness natural-language patterns: "Every 15 minutes, ..." or "... every 5 minutes"
  const durationFirst =
    /^(every|in)\s+(\d+)\s+(seconds?|minutes?|hours?|days?)\s*[,;:]\s*(.+)$/is.exec(text);
  const durationLast = /^(.+?)\s+(every|in)\s+(\d+)\s+(seconds?|minutes?|hours?|days?)\.?$/is.exec(
    text,
  );
  if (durationFirst || durationLast) {
    const [, when, amount, unit, instructions] = durationFirst ?? [
      undefined,
      durationLast?.[2],
      durationLast?.[3],
      durationLast?.[4],
      durationLast?.[1],
    ];
    const suffix = UNITS[(unit ?? "").toLowerCase()] ?? "m";
    const expression = `${(when ?? "every").toLowerCase() === "in" ? "once" : "every"}:${amount}${suffix}`;
    const step = (instructions ?? "").trim();
    return {
      valid: true,
      useNaturalField: true,
      definition: {
        name: input.name?.trim() || step.slice(0, 80),
        project: input.project,
        trigger: { kind: "schedule", expression, timezone },
        steps: [step],
        maxRuns,
        notify,
        rememberResult,
      },
      humanSummary: `Schedule "${expression}" (${timezone}) -> "${step}"`,
    };
  }

  // 2. "Every morning [at 9 AM], ..." -> cron
  const morningMatch =
    /^every\s+morning(?:\s+at\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?)?\s*[,;:]\s*(.+)$/is.exec(text);
  if (morningMatch) {
    let hour = Number(morningMatch[1] ?? "9");
    const min = Number(morningMatch[2] ?? "0");
    const mer = morningMatch[3]?.toLowerCase();
    if (mer === "pm" && hour < 12) hour += 12;
    if (mer === "am" && hour === 12) hour = 0;
    const step = (morningMatch[4] ?? "").trim();
    const expr = `${min} ${hour} * * *`;
    return {
      valid: true,
      useNaturalField: false,
      definition: {
        name: input.name?.trim() || step.slice(0, 80),
        project: input.project,
        trigger: { kind: "schedule", expression: expr, timezone },
        steps: [step],
        maxRuns,
        notify,
        rememberResult,
      },
      humanSummary: `Daily cron "${expr}" (${timezone}) -> "${step}"`,
    };
  }

  // 3. "Every day at HH:MM, ..." or "Every day at 9 AM, ..."
  const dayMatch =
    /^every\s+day\s+at\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*[,;:]\s*(.+)$/is.exec(text);
  if (dayMatch) {
    let hour = Number(dayMatch[1] ?? "9");
    const min = Number(dayMatch[2] ?? "0");
    const mer = dayMatch[3]?.toLowerCase();
    if (mer === "pm" && hour < 12) hour += 12;
    if (mer === "am" && hour === 12) hour = 0;
    const step = (dayMatch[4] ?? "").trim();
    const expr = `${min} ${hour} * * *`;
    return {
      valid: true,
      useNaturalField: !mer && Boolean(dayMatch[2]),
      definition: {
        name: input.name?.trim() || step.slice(0, 80),
        project: input.project,
        trigger: { kind: "schedule", expression: expr, timezone },
        steps: [step],
        maxRuns,
        notify,
        rememberResult,
      },
      humanSummary: `Daily cron "${expr}" (${timezone}) -> "${step}"`,
    };
  }

  // 4. "Every Friday [at 5 PM], ..."
  const weekdayMatch =
    /^every\s+(monday|tuesday|wednesday|thursday|friday|saturday|sunday)(?:\s+at\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?)?\s*[,;:]\s*(.+)$/is.exec(
      text,
    );
  if (weekdayMatch) {
    const dow = WEEKDAYS[(weekdayMatch[1] ?? "monday").toLowerCase()] ?? 1;
    let hour = Number(weekdayMatch[2] ?? "9");
    const min = Number(weekdayMatch[3] ?? "0");
    const mer = weekdayMatch[4]?.toLowerCase();
    if (mer === "pm" && hour < 12) hour += 12;
    if (mer === "am" && hour === 12) hour = 0;
    const step = (weekdayMatch[5] ?? "").trim();
    const expr = `${min} ${hour} * * ${dow}`;
    return {
      valid: true,
      useNaturalField: false,
      definition: {
        name: input.name?.trim() || step.slice(0, 80),
        project: input.project,
        trigger: { kind: "schedule", expression: expr, timezone },
        steps: [step],
        maxRuns,
        notify,
        rememberResult,
      },
      humanSummary: `Weekly cron "${expr}" (${timezone}) -> "${step}"`,
    };
  }

  // 5. File / condition triggers
  const guard = /^when\s+file\s+"([^"]+)"\s+(exists|is missing|is nonempty)\s*[,;:]\s*(.+)$/is.exec(
    text,
  );
  if (guard) {
    const step = (guard[3] ?? "").trim();
    const state =
      guard[2]?.toLowerCase() === "exists"
        ? "exists"
        : guard[2]?.toLowerCase().endsWith("nonempty")
          ? "nonempty"
          : "missing";
    const path = guard[1] ?? "";
    return {
      valid: true,
      useNaturalField: true,
      definition: {
        name: input.name?.trim() || step.slice(0, 80),
        project: input.project,
        trigger: { kind: "condition", path, state },
        steps: [step],
        maxRuns,
        notify,
        rememberResult,
      },
      humanSummary: `Condition trigger: file "${path}" ${state} -> "${step}"`,
    };
  }

  const file = /^when\s+file\s+"([^"]+)"\s+is\s+(created|changed|deleted)\s*[,;:]\s*(.+)$/is.exec(
    text,
  );
  if (file) {
    const step = (file[3] ?? "").trim();
    const event = (file[2] ?? "changed").toLowerCase() as "created" | "changed" | "deleted";
    const path = file[1] ?? "";
    return {
      valid: true,
      useNaturalField: true,
      definition: {
        name: input.name?.trim() || step.slice(0, 80),
        project: input.project,
        trigger: { kind: "file", path, event },
        steps: [step],
        maxRuns,
        notify,
        rememberResult,
      },
      humanSummary: `File trigger: "${path}" ${event} -> "${step}"`,
    };
  }

  return {
    valid: false,
    error:
      'Could not parse schedule cleanly. Examples: "Every 1 minute, summarize status", "Every morning at 9 AM, review project", "When file \\"report.txt\\" is changed, analyze it".',
    useNaturalField: false,
    definition: {
      name: input.name?.trim() || text.slice(0, 80),
      project: input.project,
      trigger: { kind: "schedule", expression: "every:1h", timezone },
      steps: [text],
      maxRuns,
      notify,
      rememberResult,
    },
    humanSummary: "",
  };
}
