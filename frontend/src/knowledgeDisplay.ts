// 知识点名称来自教材抽取，部分直接是英文原句。
// 展示时用「所属章节」作为标题、原句作为补充，不编造新的知识名称。
const CJK = /[\u4e00-\u9fa5]/;

export function looksLikeSourceSentence(name: string): boolean {
  if (CJK.test(name)) return false;
  const words = name.trim().split(/\s+/);
  if (words.length < 3) return false;
  // 以大写字母开头的短术语（如 "Pre-increment"）不算句子。
  return /[a-z]/.test(name) && name.length > 18;
}

export function knowledgeTitle(name: string, chapter?: string): string {
  if (looksLikeSourceSentence(name) && chapter) return chapter;
  return name;
}

export function knowledgeSubtitle(name: string, chapter?: string): string | null {
  if (looksLikeSourceSentence(name) && chapter) return `教材原文：${name}`;
  return null;
}
