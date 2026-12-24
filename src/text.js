export function normalizeDocument(text){return String(text??'').replace(/\r\n?/g,'\n').trim()}
