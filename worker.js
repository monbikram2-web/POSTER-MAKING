const TEXT_MODEL = "@cf/google/gemma-4-26b-a4b-it";
const IMAGE_MODEL = "@cf/black-forest-labs/flux-1-schnell";
const MAX_PROMPT_LENGTH = 4000;

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "GET, POST, OPTIONS",
      "access-control-allow-headers": "Content-Type",
      "cache-control": "no-store"
    }
  });
}

function readText(result) {
  if (typeof result === "string") return result;
  const content = result?.response
    ?? result?.choices?.[0]?.message?.content
    ?? result?.output_text
    ?? result?.text
    ?? "";
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content.map(part => typeof part === "string" ? part : (part?.text || "")).join("\\n");
  }
  return "";
}

function extractJson(text) {
  const raw = String(text || "").trim()
    .replace(/^\`\`\`(?:json)?\s*/i, "")
    .replace(/\s*\`\`\`$/, "");
  try {
    const value = JSON.parse(raw);
    if (value && typeof value === "object" && !Array.isArray(value)) return value;
  } catch {}
  // Find the first complete JSON object, ignoring braces inside quoted strings.
  for (let start = raw.indexOf("{"); start >= 0; start = raw.indexOf("{", start + 1)) {
    let depth = 0, inString = false, escaped = false;
    for (let i = start; i < raw.length; i++) {
      const ch = raw[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === "\\\\") escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') inString = true;
      else if (ch === "{") depth++;
      else if (ch === "}" && --depth === 0) {
        try {
          const value = JSON.parse(raw.slice(start, i + 1));
          if (value && typeof value === "object" && !Array.isArray(value)) return value;
        } catch {}
        break;
      }
    }
  }
  throw new Error("The text model did not return valid JSON.");
}

function cleanString(value, max = 220) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function cleanDesign(value) {
  const d = value && typeof value === "object" ? value : {};
  const hex = (v, fallback) => /^#[0-9a-fA-F]{6}$/.test(v || "") ? v : fallback;
  const n = Number(d.scene);
  const layout = Number(d.layout);
  const size = Number(d.size);
  return {
    pre: cleanString(d.pre, 50),
    title: cleanString(d.title, 80),
    upl: cleanString(d.upl, 50),
    big: cleanString(d.big, 120),
    msg: cleanString(d.msg, 260),
    il: cleanString(d.il, 50),
    iv: cleanString(d.iv, 50),
    ir: cleanString(d.ir, 50),
    name: cleanString(d.name, 60),
    scene: Number.isInteger(n) && n >= 0 && n <= 8 ? n : 0,
    layout: layout === 1 ? 1 : 0,
    c1: hex(d.c1, "#9f1239"),
    c2: hex(d.c2, "#fff4c2"),
    c3: hex(d.c3, "#7f1d1d"),
    size: Number.isFinite(size) ? Math.min(115, Math.max(70, size)) : 100
  };
}

async function makeDesign(env, prompt) {
  const instruction = [
    "You are an expert Bengali poster copywriter and layout planner.",
    "Return ONLY one valid JSON object. No markdown fences or explanation.",
    "Write all visible poster text in natural, correct Bengali script.",
    "Never invent dates, times, names, statistics, addresses, or factual claims. Leave unknown info fields empty.",
    "Keep title 2-4 words, big 4-6 words, msg at most 25 Bengali words.",
    "Choose scene from 0..8: 0 sunrise/river, 1 lamps/light, 2 autumn kash flowers, 3 Eid moon, 4 Christmas, 5 national flag, 6 birthday, 7 lotus/learning, 8 generic flowers.",
    "Choose layout 0 or 1. Colors c1/c2/c3 must be six-digit hex colors.",
    "Create image_prompt in English as a detailed, subject-specific visual brief for the image model. The background must visibly depict the exact event/topic and the user’s explicit background customization instructions from the request. Do not use generic flowers, generic nature, or unrelated scenery unless the topic or user specifically asks for them. For Durga Puja, use relevant Durga Puja visual elements such as a tasteful Durga idol/pandal, dhak, conch, lamps, alpana, or festive lights as appropriate; for education use books/classroom/learning elements; for healthcare use clean medical/healthcare visuals; for civic or political topics use relevant neutral civic imagery. Choose only elements that fit the actual topic. Make a polished poster BACKGROUND only, no letters, no words, no logos, no watermark. CRITICAL COMPOSITION: split the canvas into two clearly distinct vertical halves. Put the exact main subject/event illustration ONLY in the half opposite the text side specified by the user. Keep the entire text half completely empty of objects, people, idols, flowers, lamps, ornaments, patterns, highlights, or scenery; it must be a calm, plain, uniform light or dark color field with very subtle smooth gradient only, suitable for crisp Bengali typography. Do not place the subject in the center and do not let it overlap into the text half. Keep the subject large, recognizable, and fully visible in its half. Follow the user-selected publishing aspect ratio and orientation. If the user has not specified a text side, default to text left and subject right.",
    'Required JSON keys: pre,title,upl,big,msg,il,iv,ir,name,scene,layout,c1,c2,c3,size,image_prompt.'
  ].join(" ");
  const result = await env.AI.run(TEXT_MODEL, {
    messages: [
      { role: "system", content: instruction },
      { role: "user", content: prompt }
    ],
    max_tokens: 900,
    temperature: 0.2,
    chat_template_kwargs: { enable_thinking: false },
    response_format: { type: "json_object" }
  });
  let parsed;
  try {
    parsed = extractJson(readText(result));
  } catch (firstError) {
    // One repair attempt: ask the same text model to return a strict JSON object.
    const retry = await env.AI.run(TEXT_MODEL, {
      messages: [
        { role: "system", content: instruction + " CRITICAL: output must start with { and end with }. Do not include markdown, commentary, or code fences." },
        { role: "user", content: prompt + "\\n\\nYour previous response was not valid JSON. Return the complete poster design again as one valid JSON object with every required key. Do not omit keys." }
      ],
      max_tokens: 1100,
      temperature: 0.1,
      chat_template_kwargs: { enable_thinking: false },
      response_format: { type: "json_object" }
    });
    try {
      parsed = extractJson(readText(retry));
    } catch {
      throw new Error("The text model returned invalid JSON twice. Please try the edit again.");
    }
  }
  const design = cleanDesign(parsed);
  const imagePrompt = cleanString(parsed.image_prompt, 1800);
  if (!design.title && !design.big) {
    throw new Error("The text model returned an empty poster design.");
  }
  return { design, imagePrompt };
}

async function makeImage(env, prompt) {
  const result = await env.AI.run(IMAGE_MODEL, {
    prompt: prompt.slice(0, 2048),
    steps: 4
  });
  let bytes = result?.image || result?.data?.image || result?.output?.image || result;
  if (bytes instanceof ArrayBuffer) bytes = new Uint8Array(bytes);
  if (ArrayBuffer.isView(bytes)) {
    const view = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let binary = "";
    const chunkSize = 0x8000;
    for (let i = 0; i < view.length; i += chunkSize) {
      binary += String.fromCharCode(...view.subarray(i, i + chunkSize));
    }
    return btoa(binary);
  }
  if (typeof bytes === "string" && bytes.length > 100) {
    return bytes.startsWith("data:image/") && bytes.includes(",") ? bytes.slice(bytes.indexOf(",") + 1) : bytes;
  }
  throw new Error("The image model returned no usable image bytes.");
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          "access-control-allow-origin": "*",
          "access-control-allow-methods": "GET, POST, OPTIONS",
          "access-control-allow-headers": "Content-Type",
          "access-control-max-age": "86400"
        }
      });
    }

    if (url.pathname === "/api/health" && request.method === "GET") {
      return json({
        ok: true,
        service: "poster-ai-api",
        textModel: TEXT_MODEL,
        imageModel: IMAGE_MODEL,
        aiBinding: Boolean(env.AI)
      });
    }

    if ((url.pathname === "/" && request.method === "POST") || url.pathname === "/api" || url.pathname.startsWith("/api/")) {
      if (request.method !== "POST") {
        return json({ ok: false, error: "Use POST for AI requests." }, 405);
      }
      if (!env.AI) {
        return json({ ok: false, error: "Workers AI binding AI is not configured." }, 503);
      }

      let body;
      try { body = await request.json(); }
      catch { return json({ ok: false, error: "Request body must be valid JSON." }, 400); }

      const prompt = cleanString(body?.prompt, MAX_PROMPT_LENGTH);
      if (!prompt) return json({ ok: false, error: "A non-empty prompt is required." }, 400);

      try {
        const task = body?.task || "poster_design";
        if (task !== "poster_design") {
          const result = await env.AI.run(TEXT_MODEL, {
            messages: [
              { role: "system", content: "Follow the user's instructions exactly. If JSON is requested, return only valid JSON. Preserve facts, names, dates and numbers." },
              { role: "user", content: prompt }
            ],
            max_tokens: 900,
            temperature: 0.25
          });
          return json({ text: readText(result) });
        }

        const { design, imagePrompt } = await makeDesign(env, prompt);
        let imageBase64 = null;
        if (body?.image_required !== false) {
          const visualPrompt = imagePrompt || (
            "Create a beautiful portrait background for a Bengali public greeting poster. " +
            "Theme: " + prompt + ". No text, no letters, no logo, no watermark. " +
            "Leave uncluttered space for separately rendered typography."
          );
          imageBase64 = "data:image/jpeg;base64," + await makeImage(env, visualPrompt);
        }
        return json({
          text: JSON.stringify(design),
          imageBase64,
          model: { text: TEXT_MODEL, image: imageBase64 ? IMAGE_MODEL : null }
        });
      } catch (error) {
        return json({
          ok: false,
          error: "AI request failed.",
          detail: String(error?.message || error).slice(0, 500)
        }, 502);
      }
    }

    if (env.ASSETS) return env.ASSETS.fetch(request);
    return new Response("Poster AI API is running. See /api/health.", {
      headers: { "content-type": "text/plain; charset=utf-8" }
    });
  }
};
