import {bytesToBase64, base64ToBytes, importKey, encrypt, decrypt} from './crypto.js';

const utf8 = new TextEncoder();
const rsa = {name:'RSA-OAEP', hash:'SHA-256'};
const scope = 'tuition:account-v1';
let privateKey, ownPublic;

// The passkey only locates a classroom. Each account receives its own
// encrypted copy of the original random classroom key after admission.
async function createIdentity(vault) {
  const pair = await crypto.subtle.generateKey({
    ...rsa, modulusLength:3072, publicExponent:new Uint8Array([1,0,1])
  }, true, ['encrypt','decrypt']);
  const public_key = bytesToBase64(new Uint8Array(await crypto.subtle.exportKey('spki', pair.publicKey)));
  const privateBytes = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey));
  return {public_key, private_cipher:await encrypt(vault, privateBytes, scope+public_key)};
}

export async function signIn(api, signup, fields) {
  const email = fields.email.trim().toLowerCase(), password = fields.password.trim();
  if (password.length < 12) throw new Error('Use at least 12 characters for your password.');
  const material = await crypto.subtle.importKey('raw', utf8.encode(password), 'PBKDF2', false, ['deriveBits']);
  // Separate the server login credential from the local vault encryption key.
  const bits = new Uint8Array(await crypto.subtle.deriveBits({
    name:'PBKDF2', salt:utf8.encode(scope+':'+email), iterations:600000, hash:'SHA-256'
  }, material, 512));
  const credential = bytesToBase64(bits.slice(0,32));
  const vault = await importKey(bytesToBase64(bits.slice(32)));
  let identity, data;
  if (signup) {
    identity = await createIdentity(vault);
    data = await api('/signup','POST',{...fields,email,password:credential,...identity});
  } else {
    try {
      data = await api('/login','POST',{email,password:credential});
    } catch (error) {
      if (!error.legacy) throw error;
      // Only pre-passkey accounts need to verify the old password once.
      identity = await createIdentity(vault);
      data = await api('/login','POST',{email,password,upgrade:credential,...identity});
    }
    identity = data;
  }
  const bytes = await decrypt(vault,identity.private_cipher,scope+identity.public_key,true);
  sessionStorage.setItem('tuition-identity',JSON.stringify({
    uid:data.user.id, publicKey:identity.public_key, privateBytes:bytesToBase64(bytes)
  }));
  await restoreIdentity(data.user.id);
  return data;
}

export async function restoreIdentity(uid) {
  const saved = JSON.parse(sessionStorage.getItem('tuition-identity') || 'null');
  if (!saved || uid!==saved.uid) return false;
  privateKey = await crypto.subtle.importKey('pkcs8',base64ToBytes(saved.privateBytes),rsa,false,['decrypt']);
  ownPublic = saved.publicKey;
  return true;
}

export async function seal(raw,recipient=ownPublic) {
  const publicKey = await crypto.subtle.importKey('spki',base64ToBytes(recipient),rsa,false,['encrypt']);
  const wrapped = await crypto.subtle.encrypt({name:rsa.name},publicKey,base64ToBytes(raw));
  return bytesToBase64(new Uint8Array(wrapped));
}

export async function unseal(envelope) {
  const bytes = await crypto.subtle.decrypt({name:rsa.name},privateKey,base64ToBytes(envelope));
  return bytesToBase64(new Uint8Array(bytes));
}
