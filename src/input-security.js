// Browser-side resource/shape limits. Treat lesson text as text, never HTML.
export const MAX_LESSON_BYTES = 2_000_000;
export const MAX_QUESTIONS = 500;
export const MAX_IMAGE_PIXELS = 16_000_000;
export const MAX_CUSTOM_IMAGES = 20;
const IMAGE_TYPES = new Set(['image/png','image/jpeg','image/webp','image/gif','image/avif']);
const AUDIO_TYPES = new Set(['audio/mpeg','audio/mp3','audio/wav','audio/x-wav','audio/wave','audio/ogg','audio/opus','audio/mp4','audio/aac','audio/webm','audio/flac','audio/x-flac','audio/x-m4a']);
export function validMedia(file,kind,maxBytes) {
  return !!file && typeof file.type==='string' &&
    (kind==='image'?IMAGE_TYPES:AUDIO_TYPES).has(file.type.toLowerCase()) &&
    Number.isFinite(file.size) && file.size>0 && file.size<=maxBytes &&
    typeof file.name==='string' && file.name.length<=255;
}
export function validImageDimensions(width,height) {
  return Number.isSafeInteger(width)&&Number.isSafeInteger(height)&&width>0&&height>0&&width*height<=MAX_IMAGE_PIXELS;
}
function plainText(value,max) {
  if(typeof value!=='string'||value.length>max||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value))return null;
  return value.trim()||null;
}
export function parseLessonQuestions(raw) {
  if (typeof raw!=='string'||raw.length>MAX_LESSON_BYTES) throw Error('Choose a file under 2 MB.');
  const data=JSON.parse(raw);
  if(!Array.isArray(data))throw Error('Use an array of question objects.');
  if(data.length>MAX_QUESTIONS)throw Error('Use at most 500 questions.');
  const questions=[];
  for(const q of data){
    if(!q||typeof q!=='object'||!Array.isArray(q.choices)||q.choices.length<2||q.choices.length>4||
        !Number.isInteger(q.answer)||q.answer<0||q.answer>=q.choices.length)continue;
    const prompt=plainText(q.prompt,400);
    const choices=q.choices.map(c=>plainText(c,200));
    if(!prompt||choices.some(c=>c===null))continue;
    questions.push([prompt,choices[q.answer],...choices.filter((_,i)=>i!==q.answer)]);
  }
  return questions;
}
