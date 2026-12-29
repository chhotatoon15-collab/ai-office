export type CommentCategory = "question" | "appreciation" | "complaint" | "spam" | "abuse" | "general";
export type CommentSensitivity = "low" | "sensitive_complaint" | "financial" | "legal" | "harmful";

export type ClassificationResult = {
  category: CommentCategory;
  sensitivity: CommentSensitivity;
  language: "hi" | "en" | "hinglish";
  requiresApproval: boolean;
  reasons: string[];
};

const HARMFUL_PATTERNS = [
  /\b(kill|suicide|self[- ]?harm|bomb|threat|hurt you|die|murder|attack)\b/i,
  /(मार दूंगा|आत्महत्या|धमकी)/i,
];
const LEGAL_PATTERNS = [
  /\b(lawyer|legal|court|lawsuit|sue|police|fir|consumer forum|copyright strike|defamation|notice)\b/i,
  /(वकील|कोर्ट|केस|कानूनी|पुलिस|एफआईआर)/i,
];
const FINANCIAL_PATTERNS = [
  /\b(refund|scam|fraud|cheated|money|payment|bank|upi|chargeback|stolen|paid|rupees|₹|\$|billing|invoice)\b/i,
  /(पैसे|रिफंड|धोखा|पेमेंट|बैंक|फ्रॉड|रुपये)/i,
];
const SPAM_PATTERNS = [
  /\b(free money|crypto giveaway|whatsapp me|telegram link|earn \$|sub4sub|buy followers|click here|dm for promo)\b/i,
  /(https?:\/\/\S+.*){2,}/i,
];
const ABUSE_PATTERNS = [
  /\b(idiot|stupid|trash|garbage|loser|shut up|moron|hate you|chutiya|bakwas|pagal)\b/i,
  /(बकवास|बेकार|घटिया|पागल)/i,
];
const COMPLAINT_PATTERNS = [
  /\b(not working|broken|issue|problem|worst|disappointed|bad|error|fix this|delay|terrible|late)\b/i,
  /(काम नहीं|खराब|समस्या|परेशानी|गलत|देरी)/i,
];
const APPRECIATION_PATTERNS = [
  /\b(love|great|amazing|awesome|thanks|thank you|helpful|best|nice|superb|well done|brilliant)\b/i,
  /\b(bahut accha|shukriya|dhanyawad|mast|badiya|zabardast|shandar|accha laga)\b/i,
  /(धन्यवाद|शुक्रिया|बहुत अच्छा|बढ़िया|शानदार|मस्त)/i,
];
const QUESTION_PATTERNS = [
  /\?/,
  /\b(how|what|when|where|why|which|can you|could you|please tell|kaise|kya|kab|kahan|kyun|batao|bataiye)\b/i,
  /(कैसे|क्या|कब|कहाँ|क्यों|बताओ)/i,
];
const HINGLISH_MARKERS = /\b(hai|hain|bahut|accha|nahi|kya|kaise|yaar|bhai|dost|shukriya|mera|meri|aap|karo|batao|laga|theek|bilkul|mein|aur)\b/i;

export function detectCommentLanguage(text: string): "hi" | "en" | "hinglish" {
  if (/[\u0900-\u097f]/.test(text)) return "hi";
  if (HINGLISH_MARKERS.test(text)) return "hinglish";
  return "en";
}

export function classifyComment(text: string): ClassificationResult {
  const clean = text.trim();
  const language = detectCommentLanguage(clean);
  const reasons: string[] = [];

  let sensitivity: CommentSensitivity = "low";
  let category: CommentCategory = "general";

  if (HARMFUL_PATTERNS.some((p) => p.test(clean))) {
    sensitivity = "harmful";
    category = "abuse";
    reasons.push("Potentially harmful or threatening language detected.");
  } else if (LEGAL_PATTERNS.some((p) => p.test(clean))) {
    sensitivity = "legal";
    category = "complaint";
    reasons.push("Legal or regulatory reference detected.");
  } else if (FINANCIAL_PATTERNS.some((p) => p.test(clean))) {
    sensitivity = "financial";
    category = "complaint";
    reasons.push("Financial, payment, refund, or fraud concern detected.");
  } else if (ABUSE_PATTERNS.some((p) => p.test(clean))) {
    sensitivity = "sensitive_complaint";
    category = "abuse";
    reasons.push("Abusive or hostile tone detected.");
  } else if (SPAM_PATTERNS.some((p) => p.test(clean))) {
    category = "spam";
    reasons.push("Promotional spam pattern detected.");
  } else if (COMPLAINT_PATTERNS.some((p) => p.test(clean))) {
    category = "complaint";
    sensitivity = "sensitive_complaint";
    reasons.push("Customer or viewer complaint detected.");
  } else if (QUESTION_PATTERNS.some((p) => p.test(clean))) {
    category = "question";
    reasons.push("Viewer question detected.");
  } else if (APPRECIATION_PATTERNS.some((p) => p.test(clean))) {
    category = "appreciation";
    reasons.push("Positive appreciation detected.");
  } else {
    reasons.push("General comment.");
  }

  const requiresApproval = sensitivity !== "low" || category === "complaint" || category === "abuse";
  return { category, sensitivity, language, requiresApproval, reasons };
}

export function suggestReplyTemplate(category: CommentCategory, language: "hi" | "en" | "hinglish"): string {
  if (language === "hi") {
    if (category === "appreciation") return "आपकी सराहना के लिए बहुत-बहुत धन्यवाद! ऐसे ही जुड़े रहिए।";
    if (category === "question") return "आपके सवाल के लिए धन्यवाद। मैं टीम के साथ चेक करके जल्द स्पष्ट जानकारी साझा कर रहा हूँ।";
    if (category === "complaint" || category === "abuse") return "असुविधा के लिए खेद है। कृपया अधिक विवरण साझा करें ताकि हमारी टीम इसे ठीक से देख सके। (Human review required)";
    return "आपकी टिप्पणी के लिए धन्यवाद!";
  }
  if (language === "hinglish") {
    if (category === "appreciation") return "Bahut shukriya aapke pyaar aur feedback ke liye! Aise hi support karte rahiye.";
    if (category === "question") return "Aapke sawaal ke liye thanks! Main confirm karke aapko sahi detail deta hoon.";
    if (category === "complaint" || category === "abuse") return "Aapko hui pareshani ke liye sorry. Please thodi detail share karein taaki hum isse resolve kar sakein. (Human review required)";
    return "Thanks for sharing your comment!";
  }
  if (category === "appreciation") return "Thank you so much for your kind feedback! We really appreciate your support.";
  if (category === "question") return "Thanks for asking! Let me verify the exact details so I can give you a helpful answer.";
  if (category === "complaint" || category === "abuse") return "Thank you for flagging this. We're sorry for the frustration — a team member will review this carefully. (Human review required)";
  return "Thank you for sharing your comment!";
}
