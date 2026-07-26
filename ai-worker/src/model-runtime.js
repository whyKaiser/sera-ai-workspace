const RETRIABLE_STATUS = new Set([408, 425, 429, 500, 502, 503, 504]);

function modelName(value) {
  const name = String(value || "").trim();
  return name.startsWith("@cf/") && name.length <= 160 ? name : "";
}

export function modelCandidates(env, defaultModel) {
  const primary = modelName(env?.AI_MODEL_PRIMARY) || defaultModel;
  const fallback = modelName(env?.AI_MODEL_FALLBACK);
  return fallback && fallback !== primary ? [primary, fallback] : [primary, primary];
}

export function isRetriableModelError(error) {
  const status = Number(error?.status || error?.statusCode || error?.cause?.status || 0);
  if (RETRIABLE_STATUS.has(status)) return true;
  const message = String(error?.message || error).toLowerCase();
  return /timeout|timed out|rate limit|capacity|temporar|unavailable|overload|connection|network/.test(message);
}

export async function runModelWithFallback(ai, env, defaultModel, input) {
  const candidates = modelCandidates(env, defaultModel);
  let lastError;

  for (let index = 0; index < candidates.length; index += 1) {
    try {
      const result = await ai.run(candidates[index], input);
      return {
        result,
        model: candidates[index],
        retried: index > 0,
        fallbackUsed: index > 0 && candidates[index] !== candidates[0],
      };
    } catch (error) {
      lastError = error;
      if (!isRetriableModelError(error) || index === candidates.length - 1) throw error;
    }
  }

  throw lastError;
}

export async function recordModelEvent(db, event) {
  try {
    await db.prepare(`
      INSERT INTO system_events(
        id, event_type, user_id, conversation_id, mode, model,
        duration_ms, success, retry_used, fallback_used, error_code, created_at
      ) VALUES(?, 'model_request', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(
      crypto.randomUUID(),
      event.userId || null,
      event.conversationId || null,
      event.mode || null,
      event.model || null,
      Math.max(0, Math.round(Number(event.durationMs) || 0)),
      event.success ? 1 : 0,
      event.retried ? 1 : 0,
      event.fallbackUsed ? 1 : 0,
      event.errorCode || null,
      new Date().toISOString(),
    ).run();
  } catch (error) {
    console.error(JSON.stringify({
      message: String(error?.message || error),
      phase: "model_event",
    }));
  }
}
