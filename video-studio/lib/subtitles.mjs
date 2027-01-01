/**
 * Subtitle files (SRT/VTT) and STIHLDecoder brand ASS layers:
 * intro, step numbering, instruction bars, info bar, footer disclaimer,
 * replacement texts for covered on-screen text, and subtitles.
 */
import { normalizeText, round } from './util.mjs';
import { assColor, normalizeHex, brandText, stepLabel, contrastRatio } from './brand.mjs';

export function formatSrtTime(seconds) {
  const total = Math.max(0, Number(seconds) || 0);
  const ms = Math.round((total % 1) * 1000);
  const s = Math.floor(total) % 60;
  const m = Math.floor(total / 60) % 60;
  const h = Math.floor(total / 3600);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

export function formatVttTime(seconds) {
  return formatSrtTime(seconds).replace(',', '.');
}

export function buildSrt(entries = []) {
  return entries.map((entry, idx) => {
    const start = formatSrtTime(entry.start);
    const end = formatSrtTime(Math.max(entry.end, entry.start + 0.2));
    return `${idx + 1}\n${start} --> ${end}\n${normalizeText(entry.text)}\n`;
  }).join('\n');
}

export function buildVtt(entries = []) {
  const lines = ['WEBVTT', ''];
  entries.forEach((entry) => {
    lines.push(`${formatVttTime(entry.start)} --> ${formatVttTime(Math.max(entry.end, entry.start + 0.2))}`);
    lines.push(normalizeText(entry.text));
    lines.push('');
  });
  return lines.join('\n');
}

export function formatAssTime(seconds) {
  const total = Math.max(0, Number(seconds) || 0);
  const cs = Math.round((total % 1) * 100);
  const s = Math.floor(total) % 60;
  const m = Math.floor(total / 60) % 60;
  const h = Math.floor(total / 3600);
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

export function assEscape(text) {
  return String(text || '')
    .replace(/\\/g, '\\​')
    .replace(/\{/g, '(')
    .replace(/\}/g, ')')
    .replace(/\r?\n/g, '\\N')
    .trim();
}

function styleLine({ name, font, size, primary, outline = '#121824', back = '#121824', bold = -1, borderStyle = 1, outlineWidth = 3, shadow = 0, alignment = 5, marginL = 40, marginR = 40, marginV = 40 }) {
  return `Style: ${name},${font},${size},${assColor(primary)},${assColor(primary)},${assColor(outline)},${assColor(back)},${bold},0,0,0,100,100,0,0,${borderStyle},${outlineWidth},${shadow},${alignment},${marginL},${marginR},${marginV},1`;
}

function dialogue({ start, end, style, text, layer = 0 }) {
  if (end <= start || !text) return '';
  return `Dialogue: ${layer},${formatAssTime(start)},${formatAssTime(end)},${style},,0,0,0,,${assEscape(text)}`;
}

/**
 * Build a full ASS script for one output variant.
 * All times are output-timeline seconds (after intro/outro and silence cuts).
 */
export function buildBrandAss({
  brand,
  lang = 'nl',
  width,
  height,
  orientation = 'landscape',
  introSeconds = 3,
  outroSeconds = 4,
  totalDuration,
  steps = [],
  replacements = [],
  subtitles = [],
  includeSubtitles = true,
  title = '',
  durationLabel = '',
  warnings = []
}) {
  const portrait = orientation === 'portrait';
  const colors = brand.colors;
  const font = brand.typography.font_family;
  const scale = portrait ? 1 : 1;
  const sizes = {
    title: portrait ? brand.typography.title_size_portrait : brand.typography.title_size_landscape,
    kicker: portrait ? brand.typography.kicker_size_portrait : brand.typography.kicker_size_landscape,
    stepTitle: portrait ? brand.typography.step_title_size_portrait : brand.typography.step_title_size_landscape,
    stepText: portrait ? brand.typography.step_text_size_portrait : brand.typography.step_text_size_landscape,
    subtitle: portrait ? brand.typography.subtitle_size_portrait : brand.typography.subtitle_size_landscape,
    footer: portrait ? brand.typography.footer_size_portrait : brand.typography.footer_size_landscape
  };
  const barHeight = portrait ? brand.info_bar.portrait_height : brand.info_bar.landscape_height;
  const margin = portrait ? 56 : 64;
  const events = [];

  // Intro card
  if (introSeconds > 0) {
    events.push({ layer: 0, start: 0.05, end: introSeconds - 0.05, style: 'Kicker', text: brandText(brand, 'intro', 'kicker', lang) });
    events.push({ layer: 0, start: 0.05, end: introSeconds - 0.05, style: 'IntroTitle', text: title || brandText(brand, 'intro', 'title', lang) });
    events.push({ layer: 0, start: 0.05, end: introSeconds - 0.05, style: 'IntroSub', text: brandText(brand, 'intro', 'subtitle', lang) });
    events.push({ layer: 0, start: 0.05, end: introSeconds - 0.05, style: 'IntroNote', text: brandText(brand, 'intro', 'note', lang) });
  }

  // Outro card
  if (outroSeconds > 0) {
    const start = Math.max(0, (totalDuration || 0) - outroSeconds) + 0.05;
    events.push({ layer: 0, start, end: totalDuration, style: 'IntroTitle', text: brandText(brand, 'outro', 'title', lang) });
    events.push({ layer: 0, start, end: totalDuration, style: 'IntroSub', text: brandText(brand, 'outro', 'subtitle', lang) });
    events.push({ layer: 0, start, end: totalDuration, style: 'IntroNote', text: `${brand.site_label} · ${brand.site_url.replace(/^https?:\/\//, '')}` });
  }

  // Persistent info bar footer
  if (totalDuration > 0) {
    const disclaimer = brand.disclaimer?.[lang] || brand.disclaimer?.nl || '';
    events.push({ layer: 2, start: 0, end: totalDuration, style: 'Footer', text: `${brand.site_label}  ·  ${disclaimer}` });
  }

  // Step panels: step number badge + instruction bar (top area, below logo)
  for (const step of steps) {
    if (!step || step.end <= step.start) continue;
    const label = stepLabel(brand, lang, step.number ?? '');
    const text = normalizeText(step.text || step.title || '');
    events.push({
      layer: 3,
      start: step.start,
      end: step.end,
      style: 'StepTitle',
      text: label
    });
    events.push({
      layer: 3,
      start: step.start,
      end: step.end,
      style: 'StepText',
      text
    });
  }

  // Replacement texts for covered source text regions
  for (const rep of replacements) {
    if (!rep || rep.end <= rep.start) continue;
    const x = Math.round(rep.bbox.x0 * width);
    const y = Math.round(((rep.bbox.y0 + rep.bbox.y1) / 2) * height);
    const boxW = Math.max(80, Math.round((rep.bbox.x1 - rep.bbox.x0) * width));
    const boxH = Math.max(30, Math.round((rep.bbox.y1 - rep.bbox.y0) * height));
    const fontSize = Math.max(portrait ? 30 : 26, Math.min(Math.round(boxH * 0.55), portrait ? 64 : 52));
    events.push({
      layer: 4,
      start: rep.start, end: rep.end,
      style: 'Replacement',
      raw: true,
      text: `{\\an5\\pos(${Math.round(rep.bbox.x0 * width + boxW / 2)},${y})\\fs${fontSize}\\q2}${assEscape(rep.text)}`
    });
  }

  // Branded safety warning cards (used when vertical reframing crops a source warning)
  for (const warning of warnings) {
    if (!warning || !warning.text || warning.end <= warning.start) continue;
    events.push({ layer: 6, start: warning.start, end: warning.end, style: 'Warning', text: warning.text });
  }

  // Burned-in subtitles
  if (includeSubtitles) {
    for (const sub of subtitles) {
      if (!sub || sub.end <= sub.start) continue;
      events.push({
        layer: 5,
        start: sub.start,
        end: sub.end,
        style: 'Subtitle',
        text: sub.text
      });
    }
  }

  const script = [];
  script.push('[Script Info]');
  script.push('ScriptType: v4.00+');
  script.push(`PlayResX: ${width}`);
  script.push(`PlayResY: ${height}`);
  script.push('WrapStyle: 0');
  script.push('ScaledBorderAndShadow: yes');
  script.push('YCbCr Matrix: TV.709');
  script.push('');
  script.push('[V4+ Styles]');
  script.push('Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding');
  script.push(styleLine({
    name: 'IntroTitle', font, size: sizes.title, primary: colors.white, outline: colors.orange,
    borderStyle: 1, outlineWidth: 4, alignment: 5, marginL: margin, marginR: margin
  }));
  script.push(styleLine({
    name: 'Kicker', font, size: sizes.kicker, primary: colors.orange, borderStyle: 1, outlineWidth: 2,
    alignment: 2, marginL: margin, marginR: margin, marginV: portrait ? 1140 : 600
  }));
  script.push(styleLine({
    name: 'IntroSub', font, size: sizes.stepText, primary: colors.white,
    borderStyle: 1, outlineWidth: 2, alignment: 2, marginL: margin, marginR: margin, marginV: portrait ? 700 : 360
  }));
  script.push(styleLine({
    name: 'IntroNote', font, size: sizes.footer, primary: colors.muted,
    borderStyle: 1, outlineWidth: 0, alignment: 2, marginL: margin, marginR: margin, marginV: portrait ? 560 : 240
  }));
  script.push(styleLine({
    name: 'StepTitle', font, size: sizes.stepTitle, primary: colors.dark, back: colors.orange,
    outline: colors.orange, borderStyle: 3, outlineWidth: 14, alignment: 7,
    marginL: margin, marginR: margin, marginV: portrait ? 96 : 80
  }));
  script.push(styleLine({
    name: 'StepText', font, size: sizes.stepText, primary: colors.white, back: colors.dark,
    outline: colors.dark, borderStyle: 3, outlineWidth: 16, shadow: 0, alignment: 7,
    marginL: margin, marginR: margin, marginV: portrait ? 176 : 152
  }));
  script.push(styleLine({
    name: 'Footer', font, size: sizes.footer, primary: colors.white, back: colors.dark,
    outline: colors.dark, borderStyle: 1, outlineWidth: 0, alignment: 2,
    marginL: margin, marginR: margin, marginV: Math.round(barHeight * 0.25)
  }));
  script.push(styleLine({
    name: 'Subtitle', font, size: sizes.subtitle, primary: colors.white, back: colors.dark,
    outline: colors.dark, borderStyle: 3, outlineWidth: 12, alignment: 2,
    marginL: margin, marginR: margin, marginV: barHeight + (portrait ? 70 : 40)
  }));
  script.push(styleLine({
    name: 'Warning', font, size: portrait ? 38 : 34, primary: colors.dark, back: colors.orange,
    outline: colors.orange, borderStyle: 3, outlineWidth: 16, alignment: 2,
    marginL: margin, marginR: margin, marginV: barHeight + (portrait ? 104 : 52)
  }));
  script.push(styleLine({
    name: 'Replacement', font, size: 40, primary: colors.orange, back: colors.anthracite,
    outline: colors.anthracite, borderStyle: 3, outlineWidth: 8, alignment: 5,
    marginL: 0, marginR: 0, marginV: 0
  }));
  script.push('');
  script.push('[Events]');
  script.push('Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text');
  for (const ev of events) {
    if (ev.raw) {
      script.push(`Dialogue: ${ev.layer},${formatAssTime(ev.start)},${formatAssTime(ev.end)},${ev.style},,0,0,0,,${ev.text}`);
    } else {
      script.push(dialogue(ev));
    }
  }
  return `${script.join('\n')}\n`;
}

/**
 * ASS overlay for thumbnails: brand frame, kicker, headline, footer.
 */
export function buildThumbnailAss({ brand, lang = 'nl', width, height, orientation, headline, kicker, footer }) {
  const colors = brand.colors;
  const font = brand.typography.font_family;
  const portrait = orientation === 'portrait';
  const th = brand.thumbnail;
  const headlineSize = portrait ? th.headline_size_portrait : th.headline_size_landscape;
  const kickerSize = portrait ? th.kicker_size_portrait : th.kicker_size_landscape;
  const footerSize = portrait ? th.footer_size_portrait : th.footer_size_landscape;
  const margin = portrait ? 64 : 72;
  const lines = [];
  lines.push('[Script Info]');
  lines.push('ScriptType: v4.00+');
  lines.push(`PlayResX: ${width}`);
  lines.push(`PlayResY: ${height}`);
  lines.push('WrapStyle: 0');
  lines.push('ScaledBorderAndShadow: yes');
  lines.push('');
  lines.push('[V4+ Styles]');
  lines.push('Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding');
  lines.push(styleLine({ name: 'ThumbKicker', font, size: kickerSize, primary: colors.orange, back: colors.dark, borderStyle: 3, outlineWidth: 10, alignment: 7, marginL: margin, marginR: margin, marginV: portrait ? 250 : 170 }));
  lines.push(styleLine({ name: 'ThumbHeadline', font, size: headlineSize, primary: colors.white, back: colors.dark, borderStyle: 3, outlineWidth: 18, alignment: 7, marginL: margin, marginR: margin, marginV: portrait ? 120 : 90 }));
  lines.push(styleLine({ name: 'ThumbFooter', font, size: footerSize, primary: colors.white, back: colors.orange, outline: colors.orange, borderStyle: 3, outlineWidth: 12, alignment: 2, marginL: margin, marginR: margin, marginV: portrait ? 120 : 54 }));
  lines.push('');
  lines.push('[Events]');
  lines.push('Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text');
  lines.push(`Dialogue: 0,0:00:00.00,0:00:10.00,ThumbKicker,,0,0,0,,${assEscape(kicker || brand.site_label)}`);
  lines.push(`Dialogue: 0,0:00:00.00,0:00:10.00,ThumbHeadline,,0,0,0,,${assEscape(headline)}`);
  lines.push(`Dialogue: 0,0:00:00.00,0:00:10.00,ThumbFooter,,0,0,0,,${assEscape(footer || `${brand.site_label} · ${brand.site_url.replace(/^https?:\/\//, '')}`)}`);
  return `${lines.join('\n')}\n`;
}

/**
 * Readability checks for the rendered instruction text.
 */
export function checkReadability({ brand, width, height, orientation, steps = [] }) {
  const colors = brand.colors;
  const portrait = orientation === 'portrait';
  const warnings = [];
  const fontSize = portrait ? brand.typography.step_text_size_portrait : brand.typography.step_text_size_landscape;
  const minFont = portrait ? 40 : 30;
  if (fontSize < minFont) warnings.push(`Instructietekst is kleiner dan ${minFont}px; verhoog de lettergrootte in het huisstijlprofiel.`);
  const contrast = contrastRatio(colors.white, colors.dark);
  if (contrast < 4.5) warnings.push(`Contrast wit op donker is ${round(contrast)}:1 (onder 4,5:1).`);
  const maxChars = portrait ? 34 : 62;
  for (const step of steps) {
    const text = String(step.text || step.title || '');
    if (text.length > maxChars * 2.2) warnings.push(`Stap ${step.number}: tekst is lang (${text.length} tekens) en kan worden afgekapt in beeld.`);
  }
  return {
    font_size_px: fontSize,
    min_font_px: minFont,
    contrast_white_on_dark: round(contrast),
    max_recommended_chars: maxChars,
    warnings,
    ok: warnings.length === 0
  };
}
