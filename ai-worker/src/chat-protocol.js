export function encodeSseEvent(encoder, event, data) {
  return encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

export function streamedText(payload) {
  if (!payload || typeof payload !== "object") return "";
  if (typeof payload.response === "string") return payload.response;
  if (typeof payload.text === "string") return payload.text;
  if (typeof payload.delta === "string") return payload.delta;
  if (typeof payload.delta?.content === "string") return payload.delta.content;
  if (typeof payload.choices?.[0]?.text === "string") return payload.choices[0].text;
  if (typeof payload.choices?.[0]?.message?.content === "string") return payload.choices[0].message.content;
  if (typeof payload.choices?.[0]?.delta?.content === "string") return payload.choices[0].delta.content;
  return "";
}

export function streamedMetadata(payload) {
  if (!payload || typeof payload !== "object") return { finishReason: "", usage: null };
  const choice = Array.isArray(payload.choices) ? payload.choices[0] : null;
  const finishReason = choice?.finish_reason ?? choice?.stop_reason ?? payload.finish_reason ?? payload.stop_reason;
  const usage = payload.usage && typeof payload.usage === "object" ? payload.usage : null;
  return {
    finishReason: typeof finishReason === "string" ? finishReason : "",
    usage,
  };
}

export function outputTokenCount(usage) {
  if (!usage || typeof usage !== "object") return null;
  const value = usage.completion_tokens ?? usage.output_tokens;
  return Number.isFinite(Number(value)) ? Number(value) : null;
}

function lengthLimited(reason) {
  return ["length", "model_length", "max_tokens", "max_length"].includes(String(reason || "").toLowerCase());
}

export function likelyIncompleteReply(reply, finishReason = "", usage = null, maxTokens = 0) {
  if (lengthLimited(finishReason)) return true;
  const outputTokens = outputTokenCount(usage);
  if (outputTokens !== null && maxTokens > 0 && outputTokens >= maxTokens) return true;
  const text = String(reply || "").trim();
  if (!text) return false;
  if ((text.match(/```/g) || []).length % 2 === 1) return true;
  return /(?:^|\s)[\p{Script=Arabic}]$/u.test(text);
}

function parseUpstreamFrame(frame) {
  const data = frame
    .split(/\r?\n/)
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice(5).trimStart())
    .join("\n")
    .trim();
  if (!data) return { deltas: [], done: false, finishReason: "", usage: null };
  if (data === "[DONE]") return { deltas: [], done: true, finishReason: "", usage: null };

  try {
    const payload = JSON.parse(data);
    const text = streamedText(payload);
    const metadata = streamedMetadata(payload);
    return { deltas: text ? [text] : [], done: false, ...metadata };
  } catch {
    return { deltas: [], done: false, finishReason: "", usage: null };
  }
}

export function parseUpstreamSse(buffer = "", chunk = "", flush = false) {
  let source = `${buffer}${chunk}`;
  const deltas = [];
  let done = false;
  let finishReason = "";
  let usage = null;
  let boundary = source.search(/\r?\n\r?\n/);

  while (!done && boundary !== -1) {
    const frame = source.slice(0, boundary);
    const separator = source.slice(boundary).match(/^\r?\n\r?\n/)?.[0] || "\n\n";
    source = source.slice(boundary + separator.length);
    const parsed = parseUpstreamFrame(frame);
    deltas.push(...parsed.deltas);
    done = parsed.done;
    if (parsed.finishReason) finishReason = parsed.finishReason;
    if (parsed.usage) usage = parsed.usage;
    boundary = source.search(/\r?\n\r?\n/);
  }

  if (!done && flush && source.trim()) {
    const parsed = parseUpstreamFrame(source);
    deltas.push(...parsed.deltas);
    done = parsed.done;
    if (parsed.finishReason) finishReason = parsed.finishReason;
    if (parsed.usage) usage = parsed.usage;
    source = "";
  }

  return { buffer: done ? "" : source, deltas, done, finishReason, usage };
}
