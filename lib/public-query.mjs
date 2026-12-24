// Shared by the browser preview and the search boundary. Heuristics reduce
// exposure but cannot certify anonymity. The user must review the actual query.
const identifiers = [
  // The composer appends all attachments after the question. A partial or
  // malformed closing tag must never turn their contents back into a question.
  /(?:<attachment\b|\[attached file\s*:)[\s\S]*/i,
  /(?:\b(?:https?|file|ftp):\/\/|\bwww\.|\bdata:[^\s,]+,)[^\s，。！？；]+/gi,
  /[\w.!#$%&'*+/=?^_\x60{|}~-]+@[\w.-]+|@[\w.-]+/g,
  /\b(?:[\w-]+\.)+(?:com|org|net|edu|gov|io|cn|co|dev|app|test|invalid)\b(?:[/?#][^\s，。！？；]*)?/gi,
  /\b(?:\d{1,3}\.){3}\d{1,3}\b/g,
  /(?:\b(?:workspace|uploads)\/|\/(?:Users|home|private|tmp)\/|[a-z]:\\)[^\s，。！？；]+/gi,
  /[\w.-]+\.(?:pdf|docx?|xlsx?|pptx?|txt|csv|json|png|jpe?g|heic|webp)\b/gi,

  // Addresses and explicitly labelled identifiers, including alphanumeric IDs.
  /\b\d{1,6}\s+(?:[\w.'-]+\s+){1,4}(?:st|street|ave|avenue|rd|road|blvd|boulevard|dr|drive|ln|lane|ct|court|way|pl|place)\b\.?(?:,?\s*(?:apt\.?|unit|suite|#)\s*[\w-]+)?/gi,
  /\b(?:[A-Z][a-z'-]+ ){0,3}[A-Z][a-z'-]+,? [A-Z]{2} \d{5}(?:-\d{4})?\b/g,
  /[\u4e00-\u9fff]{1,32}(?:路|街|大道|巷)\s*\d+号(?:\d+[楼层栋室单元]+)*/g,
  /(?:\b(?:ssn|mrn|patient id|student id|id|passport|account|policy|api key|password|token)\b|身份证号?|账号|病历号|学号|护照号|密码|微信号)\s*(?:number|no\.?)?\s*[:=#]?\s*[\w.-]+/gi,
  /\b\d{3}-\d{2}-\d{4}\b|\d{17}[\dXx]|\b[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}\b/gi,

  // Calendar dates before phone numbers. Leave quantities and verse numbers alone.
  /\b(?:\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4})\b|(?:\d{4}年)?\d{1,2}月\d{1,2}[日号]/g,
  /\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.? \d{1,2}(?:st|nd|rd|th)?(?:,? \d{4})?\b/gi,
  /(?:\+\d{1,3}[ .-]?)?(?:\(\d{2,4}\)\s*)?\d(?:[ .-]?\d){6,}(?:\s*(?:ext\.?|x)\s*\d+)?|\b\d{5}(?:-\d{4})?\b/gi,

  // Name cues and likely full names. No dictionary of actual people or accounts.
  /\b(?:[Mm]y name is|[Nn]ame:|[Pp]atient:|named|Mr\.?|Mrs\.?|Ms\.?|Dr\.?)\s+[\p{L}\p{M}'’-]+(?:\s+(?:\p{Lu}\.\s+)?\p{Lu}[\p{L}\p{M}'’-]+){0,2}/gu,
  /\b(?:[Ii] am|[Ii]['’]m|[Mm]y (?:friend|wife|husband|daughter|son|doctor))\s+\p{Lu}[\p{L}\p{M}'’-]+(?:\s+\p{Lu}[\p{L}\p{M}'’-]+){0,2}/gu,
  /\p{Lu}[\p{Ll}\p{M}'’-]+(?:\s+(?:\p{Lu}\.\s+)?\p{Lu}[\p{Ll}\p{M}'’-]+){1,3}(?!\p{L})/gu,
  /(?:我叫|我是|姓名|名叫|患者)[: ]*[\u4e00-\u9fff]{2,3}(?=[\s,。?!，、;]|$)|[\u4e00-\u9fff]{1,3}(?:先生|女士|医生|教授|同学)/g,
];

export function publicQuery(text) {
  if (typeof text !== 'string' || text.length > 4000) return '';
  let query = text.replace(/[！-～]/g, c => c.normalize('NFKC')).replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, '');
  // Redaction can expose another match. Return only a stable preview, so
  // the server never silently changes a question after approval.
  for (let pass = 0; pass < 4; pass++) {
    let next = query.replace(/\s+/g, ' ').trim();
    for (const rule of identifiers) next = next.replace(rule, ' ');
    next = next.replace(/\s+/g, ' ').replace(/^[ ,;:.!?。、-]+/, '').replace(/ ([,;:.!?])/g, '$1').replace(/,{2,}/g, ',').trim();
    if (next === query) return /[\p{L}\p{N}]/u.test(next) ? next : '';
    query = next;
  }
  return '';
}
