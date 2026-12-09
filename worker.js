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
  const value = result?.response ?? result?.choices?.[0]?.message?.content ??
    result?.output_text ?? result?.text ?? result;
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(x => typeof x === "string" ? x : x?.text || "").join("\n");
  return "";
}

function extractJson(value) {
  const raw = String(value || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
  } catch {}
  for (let start = raw.indexOf("{"); start >= 0; start = raw.indexOf("{", start + 1)) {
    let depth = 0, quoted = false, escaped = false;
    for (let i = start; i < raw.length; i++) {
      const ch = raw[i];
      if (quoted) {
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === '"') quoted = false;
      } else if (ch === '"') quoted = true;
      else if (ch === "{") depth++;
      else if (ch === "}" && --depth === 0) {
        try {
          const parsed = JSON.parse(raw.slice(start, i + 1));
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
        } catch {}
        break;
      }
    }
  }
  throw new Error("Text model did not return a valid JSON object.");
}

function cleanString(value, max = 220) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function cleanDesign(value, blankMode = false) {
  const d = value && typeof value === "object" ? value : {};
  const color = (v, fallback) => /^#[0-9a-f]{6}$/i.test(v || "") ? v : fallback;
  const n = Number(d.scene), layout = Number(d.layout), size = Number(d.size);
  return {
    pre: blankMode ? "" : cleanString(d.pre, 50),
    title: blankMode ? "" : cleanString(d.title, 80),
    upl: blankMode ? "" : cleanString(d.upl, 50),
    big: blankMode ? "" : cleanString(d.big, 120),
    msg: blankMode ? "" : cleanString(d.msg, 220),
    il: blankMode ? "" : cleanString(d.il, 50),
    iv: blankMode ? "" : cleanString(d.iv, 50),
    ir: blankMode ? "" : cleanString(d.ir, 50),
    name: blankMode ? "" : cleanString(d.name, 60),
    scene: Number.isInteger(n) && n >= 0 && n <= 8 ? n : 0,
    layout: layout === 1 ? 1 : 0,
    c1: color(d.c1, "#9f1239"),
    c2: color(d.c2, "#fff4c2"),
    c3: color(d.c3, "#7f1d1d"),
    size: Number.isFinite(size) ? Math.min(110, Math.max(70, size)) : 95
  };
}

function buildArtDirection(presetName, presetCategory, userPrompt, settings) {
  const name = String(presetName || "").toLowerCase();
  const category = String(presetCategory || "").toLowerCase();
  const subject = String(userPrompt || "").slice(0, 1800);
  const base = [
    "Create a bespoke background image asset whose visual art direction belongs to the selected poster preset, not a generic stock background.",
    "Read the actual subject and identify its central visual motif before choosing any scene. The background must depict that subject, not merely use vaguely related decoration.",
    "Use a deliberate composition: clear focal subject, controlled depth, foreground-midground-background separation, believable perspective, intentional camera angle, directional lighting and a restrained palette.",
    "Reserve clean negative space only where the locked renderer's text/card region actually needs it. Do not place faces, important objects, bright highlights or detailed patterns behind text.",
    "Keep all essential subjects inside the safe crop of the image window. Avoid cutting off faces, hands, idols, products, signs or other meaningful objects.",
    "No text, letters, typography, numbers, logos, watermarks, mock poster, frames, borders or UI elements. The website adds all typography and panels.",
    "Avoid the same default orange gradient, generic flower wallpaper, random bokeh and unrelated decorative filler. Each prompt must be specific to the subject."
  ];
  const styles = [
    [/রাজকীয়|royal|durga|শারদীয়া|পূজা|ধর্মীয়|festival|উৎসব/, "ROYAL / FESTIVAL ART DIRECTION: cinematic ceremonial scene, layered architectural depth, rich vermilion, antique gold and deep jewel tones, handcrafted ornamental details inspired by the actual festival, dramatic but controlled warm light. Show authentic subject matter; do not add unrelated religious symbols."],
    [/মেলা|লোকসংস্কৃতি|গ্রামীণ|fair|folk/, "FAIR / FOLK ART DIRECTION: lively real-world fairground atmosphere, depth from foreground stalls to distant rides or stage, colorful practical lights, rich but balanced festive colors, documentary-cinematic realism. Keep one readable main focal subject."],
    [/কর্পোরেট|brand|ব্র্যান্ড|পণ্য|product|বিজ্ঞাপন|অফার|উদ্বোধন|corporate/, "PREMIUM COMMERCIAL ART DIRECTION: polished product/editorial photography, controlled studio or architectural lighting, sophisticated material detail, confident negative space, limited brand-safe palette, premium visual restraint. Never invent a logo or label."],
    [/রাজনৈতিক|জনসভা|সমাবেশ|প্রচারণা|political/, "PUBLIC CAMPAIGN ART DIRECTION: credible documentary-style civic gathering or public-service scene, clear human focal point, strong but dignified contrast, purposeful environment and clean crop. Do not invent party symbols, flags, slogans or identifiable public figures."],
    [/রক্তদান|স্বাস্থ্য|সেবামূলক|পরিবেশ|সামাজিক|civic|health/, "SOCIAL IMPACT ART DIRECTION: authentic human-centered documentary photography, empathetic expressions, relevant real-world setting, natural light, hopeful restrained palette, respectful non-staged atmosphere. Avoid sensationalism and medical misinformation."],
    [/জন্মদিন|বিবাহ|বার্ষিকী|birthday|wedding|anniversary|ব্যক্তিগত/, "PERSONAL CELEBRATION ART DIRECTION: elegant celebratory photography, refined depth, tasteful light effects and a coherent palette matched to the occasion, graceful focal arrangement and premium finish. Avoid clutter and childish clip-art unless requested."],
    [/ইউটিউব|ফেসবুক|ইনস্টাগ্রাম|ডিজিটাল|থাম্বনেইল|story|banner/, "DIGITAL EDITORIAL ART DIRECTION: high-impact focal subject, strong silhouette readability at phone size, deliberate contrast, dynamic but uncluttered framing, crisp detail and crop-safe composition."],
    [/শিক্ষা|ভর্তি|পরীক্ষা|সেমিনার|প্রশিক্ষণ|education/, "EDUCATION ART DIRECTION: credible learning environment, books/lab/classroom or the actual requested learning subject, clear natural lighting, calm intelligent palette, structured depth and uncluttered visual hierarchy."]
  ];
  const matched = styles.find(([re]) => re.test(name + " " + category + " " + subject));
  const hero = Math.min(70, Math.max(20, Number(settings.heroHeight) || 43));
  const card = Math.min(98, Math.max(55, Number(settings.cardWidth) || 88));
  const panel = Math.min(62, Math.max(38, Number(settings.panelWidth) || 49));
  return base.concat(matched ? matched[1] : "CUSTOM ART DIRECTION: derive a distinctive visual language from the exact subject; choose a subject-appropriate palette, location, materials, light and camera angle instead of generic decoration.")
    .concat(" Selected preset: " + (presetName || "সাধারণ পোস্টার") + ". Category: " + (presetCategory || "সাধারণ") + ". Image window height: " + hero + "%. Text card width: " + card + "%. Side panel width if applicable: " + panel + "%. Make the visual image crop and focal placement work with these dimensions.")
    .join(" ");
}

function makeSystemInstruction(prompt = "", settings = {}) {
  const template = Number(settings.layoutTemplate ?? settings.template ?? 4);
  const side = settings.side === "right" ? "right" : "left";
  const platform = cleanString(settings.platform, 24) || "fb";
  const panelWidth = Math.min(62, Math.max(38, Number(settings.panelWidth) || 49));
  const footerHeight = Math.min(22, Math.max(8, Number(settings.footerHeight) || 12));
  const presetName = cleanString(settings.presetName, 120) || "সাধারণ পোস্টার";
  const presetCategory = cleanString(settings.presetCategory, 40) || "সাধারণ";
  const heroHeight = Math.min(70, Math.max(20, Number(settings.heroHeight) || 43));
  const cardWidth = Math.min(98, Math.max(55, Number(settings.cardWidth) || 88));
  const visualBrief = buildArtDirection(presetName, presetCategory, prompt, settings);
  const blankMode = prompt.includes("BLANK_POSTER_LAYOUT_V1") || template === 4;
  if (blankMode) return [
    "You are an expert visual poster art director. The user requests a BLANK POSTER BACKGROUND, not a finished poster.",
    "The website has already selected and locked template 4. Never redesign, replace, reinterpret or ignore that template.",
    "The website renderer creates the exact layout: text panel on the " + side + " occupying " + panelWidth + "%, the subject image in the opposite column, and an empty footer across the bottom occupying " + footerHeight + "%.",
    "Return only a single topic-specific subject image prompt; do not ask the image model to draw the panel, footer or poster composition.",
    "Return exactly one valid JSON object. Keep all text fields pre,title,upl,big,msg,il,iv,ir,name empty. Never generate lettering, words, numbers, logos, watermarks, labels or fake text inside the image.",
    "Create image_prompt for ONE beautiful, realistic, topic-specific vertical editorial photograph/illustration ONLY. This is a subject asset, not a poster or layout. Show the main subject clearly, large, centered, with some breathing room around it, composed to crop into a narrow vertical image column. Use a visually rich, relevant environment and polished professional lighting.",
    "Absolutely no text, letters, typography, numbers, logos, borders, split panels, blank areas, poster layout, footer, watermark, graphic design panels or frames. The website itself will create the blank writing panel and footer and place this subject image in a separate right-side image window.",
    "The writing panel must contain absolutely no subject, photo, ornament, flower, lamp, texture, pattern, decorative object or visual clutter. Keep the footer empty and legible. Keep the right-side subject fully within its region and do not overlap the writing panel or footer.",
    visualBrief,
    "Choose a fresh visual concept, palette, lighting and environment appropriate to the actual subject. Keep the image asset clean and compatible with the blank template's image window.",
    "image_prompt must describe ONLY the subject photograph/illustration cropped into the image column. It must not describe the whole poster, panel, footer or layout. Explicitly forbid all text and typography.",
    "Required keys: pre,title,upl,big,msg,il,iv,ir,name,scene,layout,c1,c2,c3,size,image_prompt."
  ].join(" ");
  return [
    "You are a professional Bengali poster art director and copywriter.",
    "The website has already selected and locked template " + template + ". You MUST preserve it; never choose a different layout.",
    "Selected output platform: " + platform + ". Text panel side: " + side + ". Plain panel color: " + (settings.panelColor || "#fff8e9") + ". Panel width: " + panelWidth + "%. Hero image height: " + (settings.heroHeight || 43) + "%. Text card width: " + (settings.cardWidth || 88) + "%. Footer color: " + (settings.footerColor || "#7f1d1d") + ". Footer height: " + footerHeight + "%.",
    "The website renderer, not the image model, draws all text, panels and footer. The image model must create only a clean subject-specific image asset.",
    visualBrief,
    "Return exactly one valid JSON object, no markdown or commentary.",
    "Write natural, correct Bengali. Preserve user-provided names, dates, places, claims and exact wording when supplied.",
    "Never invent dates, times, names, addresses, phone numbers, statistics, organizations or factual claims. Leave unknown information fields empty.",
    "Use concise text: pre 0-2 words, title 1-4 words, upl 0-2 words, big 3-7 words, msg at most 18 Bengali words. Do not repeat the same greeting in multiple fields.",
    "Choose scene 0..8 only as a fallback; choose colors c1/c2/c3 as six-digit hex.",
    "The image_prompt is for a separate image model. Describe ONE beautiful, realistic, topic-specific editorial photograph/illustration ONLY. Show the actual subject clearly and prominently, composed for the image region of the locked template and exact selected visual preset. Templates 6, 7 and 8 need a wide horizontal composition; template 5 needs a vertical subject composition; templates 3 and 4 need a vertical composition that crops well into a side column; templates 0, 1 and 2 need a composition suited to the selected output canvas. Match the exact preset's visual language, palette, lighting and decorative atmosphere; do not use a generic gradient or repeat a previous background concept. Keep the image crop compatible with the selected hero height and card width. No layout instructions, no split panels, no empty text area, no typography, no letters, no logos, no watermark. For template 8, create a lively but uncluttered wide festival/event hero photograph with the main subject clearly visible. The website places this asset inside the locked template image window.",
    "Avoid generic orange gradients, empty color blocks, generic flowers or unrelated scenery. For Durga Puja depict a recognizable Durga idol/pandal and appropriate festive details; for education depict relevant books/classroom; for civic subjects depict the actual relevant civic scene; always follow the actual prompt.",
    "Required keys: pre,title,upl,big,msg,il,iv,ir,name,scene,layout,c1,c2,c3,size,image_prompt."
  ].join(" ");
}

async function makeDesign(env, prompt, settings = {}) {
  const system = makeSystemInstruction(prompt, settings);
  const result = await env.AI.run(TEXT_MODEL, {
    messages: [
      { role: "system", content: system },
      { role: "user", content: prompt }
    ],
    max_tokens: 900,
    temperature: 0.15,
    chat_template_kwargs: { enable_thinking: false },
    response_format: { type: "json_object" }
  });
  let parsed;
  try {
    parsed = extractJson(readText(result));
  } catch {
    const retry = await env.AI.run(TEXT_MODEL, {
      messages: [
        { role: "system", content: system + " Output must begin with { and end with }. Include all required keys." },
        { role: "user", content: prompt + "\nReturn a complete valid JSON object only." }
      ],
      max_tokens: 1100,
      temperature: 0.05,
      chat_template_kwargs: { enable_thinking: false },
      response_format: { type: "json_object" }
    });
    parsed = extractJson(readText(retry));
  }
  const design = cleanDesign(parsed, prompt.includes("BLANK_POSTER_LAYOUT_V1") || Number(settings.template) === 4);
  const imagePrompt = cleanString(parsed.image_prompt, 1800);
  if (!prompt.includes("BLANK_POSTER_LAYOUT_V1") && !design.title && !design.big) throw new Error("Text model returned an empty poster design.");
  if (!imagePrompt) throw new Error("Text model did not provide a subject-specific image prompt.");
  return { design, imagePrompt };
}

async function makeImage(env, prompt) {
  const result = await env.AI.run(IMAGE_MODEL, { prompt: prompt.slice(0, 2048), steps: 4 });
  const encoded = result?.image ?? result?.result?.image ?? result?.data?.image;
  if (typeof encoded !== "string" || encoded.length < 1000) {
    throw new Error("Image model returned no valid base64 image. The poster was not marked as successful.");
  }
  // FLUX.1 schnell returns a base64-encoded JPEG according to Cloudflare's model contract.
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) {
    throw new Error("Image model returned malformed image data.");
  }
  return encoded;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: {
        "access-control-allow-origin": "*",
        "access-control-allow-methods": "GET, POST, OPTIONS",
        "access-control-allow-headers": "Content-Type",
        "access-control-max-age": "86400"
      }});
    }
    if (url.pathname === "/api/health" && request.method === "GET") {
      return json({ ok: true, service: "poster-ai-api", textModel: TEXT_MODEL, imageModel: IMAGE_MODEL, aiBinding: Boolean(env.AI), imageOutput: "base64-jpeg" });
    }
    if (url.pathname === "/" || url.pathname === "/api" || url.pathname.startsWith("/api/")) {
      if (request.method !== "POST") return json({ ok: false, error: "Use POST for AI requests." }, 405);
      if (!env.AI) return json({ ok: false, error: "Workers AI binding AI is not configured." }, 503);
      let body;
      try { body = await request.json(); } catch { return json({ ok: false, error: "Request body must be valid JSON." }, 400); }
      const prompt = cleanString(body?.prompt, MAX_PROMPT_LENGTH);
      if (!prompt) return json({ ok: false, error: "A non-empty prompt is required." }, 400);
      try {
        const task = body?.task || "poster_design";
        if (task !== "poster_design") {
          const result = await env.AI.run(TEXT_MODEL, {
            messages: [
              { role: "system", content: "Follow the user's instructions exactly. Preserve facts, names, dates and numbers. Return only the requested content." },
              { role: "user", content: prompt }
            ],
            max_tokens: 900,
            temperature: 0.2,
            chat_template_kwargs: { enable_thinking: false }
          });
          return json({ ok: true, text: readText(result) });
        }
        const settings = {
          template: Number.isInteger(Number(body?.template)) ? Number(body.template) : 4,
          ...(body?.templateSettings && typeof body.templateSettings === "object" ? body.templateSettings : {})
        };
        settings.template = Math.min(48, Math.max(0, settings.template));
        const { design, imagePrompt } = await makeDesign(env, prompt, settings);
        let imageBase64 = null;
        if (body?.image_required !== false) imageBase64 = await makeImage(env, imagePrompt);
        return json({
          ok: true,
          text: JSON.stringify(design),
          imageBase64,
          imageMime: imageBase64 ? "image/jpeg" : null,
          imagePrompt,
          template: settings.template,
          templateLocked: true,
          model: { text: TEXT_MODEL, image: imageBase64 ? IMAGE_MODEL : null }
        });
      } catch (error) {
        return json({ ok: false, error: "AI poster generation failed. No incomplete poster was returned.", detail: String(error?.message || error).slice(0, 500) }, 502);
      }
    }
    if (env.ASSETS) return env.ASSETS.fetch(request);
    return new Response("Poster AI API is running. See /api/health.", { headers: { "content-type": "text/plain; charset=utf-8" } });
  }
};
