export interface RenderedEmail {
  subject: string;
  text: string;
  html: string;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Titles and bodies are generated server-side from amounts and statuses, but
 * they still pass through escaping so a sender name can never inject markup.
 */
export function renderNotificationEmail(title: string, body: string): RenderedEmail {
  return {
    subject: title,
    text: `${body}\n\n— PaySplit`,
    html:
      `<div style="font-family:system-ui,sans-serif;line-height:1.5">` +
      `<h2 style="margin:0 0 12px">${escapeHtml(title)}</h2>` +
      `<p style="margin:0 0 16px">${escapeHtml(body)}</p>` +
      `<p style="margin:0;color:#666;font-size:12px">PaySplit · test mode</p>` +
      `</div>`,
  };
}
