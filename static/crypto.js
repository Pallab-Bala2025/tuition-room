// Standard browser Web Crypto primitives. Keys never travel to the application server.
export const bytesToBase64 = bytes => {
  let s = ''; for (let i=0;i<bytes.length;i+=8192) s+=String.fromCharCode(...bytes.subarray(i,i+8192));
  return btoa(s);
};
export const base64ToBytes = text => Uint8Array.from(atob(text), c=>c.charCodeAt(0));
export const newKey = () => bytesToBase64(crypto.getRandomValues(new Uint8Array(32)));
export async function importKey(raw) {
  const bytes=base64ToBytes(raw.trim());
  if(bytes.length!==32) throw new Error('The classroom key must be the full key shared by your teacher.');
  return crypto.subtle.importKey('raw',bytes,{name:'AES-GCM'},false,['encrypt','decrypt']);
}
export async function encrypt(key, data, context) {
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const bytes=typeof data==='string'?new TextEncoder().encode(data):data;
  const result=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:new TextEncoder().encode(context)},key,bytes);
  return {iv:bytesToBase64(iv),data:bytesToBase64(new Uint8Array(result))};
}
export async function decrypt(key, payload, context, binary=false) {
  const result=await crypto.subtle.decrypt({name:'AES-GCM',iv:base64ToBytes(payload.iv),additionalData:new TextEncoder().encode(context)},key,base64ToBytes(payload.data));
  return binary?new Uint8Array(result):new TextDecoder().decode(result);
}
