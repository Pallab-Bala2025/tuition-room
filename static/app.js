import {signIn, restoreIdentity, seal, unseal} from './access.js';
import {openBoard,closeBoard,canLeaveBoard} from './whiteboard.js';
import {previewPDF, closePDF, readPDF, previewAttachment} from './reader.js';
import {newKey,importKey,encrypt,decrypt,bytesToBase64,base64ToBytes} from './crypto.js';
const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let user,csrf,rooms=[],room,state,key,rawKey,threadId,signup=false,aiAvailable=false,polling=false,revision=0,toastTimer;
const teacher=()=>user?.role==='teacher';
const context=kind=>`tuition:${room.id}:${kind}`;
const when=date=>new Date(date).toLocaleString([], {month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});
function toast(message){$('#toast').textContent=message;$('#toast').hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('#toast').hidden=true,5500);}
async function api(path,method='GET',body){
  const r=await fetch('/api'+path,{method,headers:{'Content-Type':'application/json','X-CSRF-Token':csrf||''},body:body===undefined?undefined:JSON.stringify(body)});
  const data=await r.json().catch(()=>({error:'Unexpected server response. Please try again.'}));
  if(!r.ok){if(r.status===401&&user){closeBoard();closePDF();resetInbox();close();user=null;key=null;rawKey=null;sessionStorage.clear();$('#app').hidden=true;$('#auth').hidden=false;}throw Object.assign(new Error(data.error||'Request failed.'), {status:r.status, legacy:data.legacy===true});}return data;
}
function on(id,event,fn){$(id).addEventListener(event,async e=>{try{await fn(e);}catch(error){toast(error.message);}});}
function modal(title,html){$('#modal-title').textContent=title;$('#modal-body').innerHTML=html;if(!$('#modal').open)$('#modal').showModal();}
function bindForm(id,fn){on(id,'submit',async e=>{e.preventDefault();const b=e.target.querySelector('[type=submit],button.primary');if(b)b.disabled=true;try{await fn(e.target);}finally{if(b)b.disabled=false;}});}
const close=()=>$('#modal').close();
function empty(icon,text){return `<div class="empty"><span>${icon}</span>${text}</div>`;}
function setAuth(mode){signup=mode;$('#name-field').hidden=!mode;$('#role-field').hidden=!mode;$('#auth-form').elements.name.required=mode;$('#auth-form').elements.password.autocomplete=mode?'new-password':'current-password';$('#auth-title').textContent=mode?'A new chapter starts here.':'Good to see you.';$('#auth-description').textContent=mode?'Create your account and find your classroom.':'Sign in to pick up where you left off.';$('#auth-submit').textContent=mode?'Create account →':'Sign in →';$('#signup-tab').classList.toggle('selected',mode);$('#login-tab').classList.toggle('selected',!mode);$('#auth-error').textContent='';}
on('#login-tab','click',()=>setAuth(false));on('#signup-tab','click',()=>setAuth(true));
bindForm('#auth-form',async form=>{
  $('#auth-error').textContent='';
  try {
    const data=await signIn(api,signup,Object.fromEntries(new FormData(form)));
    csrf=data.csrf;user=data.user;form.reset();await start();
  } catch(e){$('#auth-error').textContent=e.message;}
});
async function start(){
 $('#auth').hidden=true;$('#app').hidden=false;$('#user-name').textContent=user.name;$('#user-role').textContent=user.role;$('#user-avatar').textContent=user.name.slice(0,2).toUpperCase();$('#room-action').textContent=teacher()?'＋ Create classroom':'＋ Join classroom';document.querySelectorAll('.teacher-only').forEach(e=>e.hidden=!teacher());$('#date-label').textContent=new Date().toLocaleDateString([],{weekday:'long',month:'long',day:'numeric'}).toUpperCase();resetInbox();await loadRooms();await pollAlerts();
}
async function loadRooms(selected){rooms=await api('/rooms');$('#room-select').innerHTML=rooms.map(r=>`<option value="${r.id}">${esc(r.name)}</option>`).join('')||'<option>No classrooms yet</option>';if(rooms.length){await selectRoom(selected||rooms[0].id);}else{room=null;$('#welcome').hidden=false;$('#dashboard').hidden=true;$('#invite').hidden=true;$('#unlock').hidden=true;}}
async function openRoomKey(selected, raw) {
  const imported=await importKey(raw);
  const check=await decrypt(imported,selected.key_check,'tuition:key-check');
  if(check!=='tuition-room-key-v1') throw new Error('Incorrect classroom backup.');
  if(teacher() && !selected.envelope) {
    const envelope=await seal(raw);
    const result=await api('/rooms/'+selected.id+'/upgrade','POST',{envelope});
    Object.assign(selected,{envelope,passkey:result.passkey});
  }
  if(room!==selected) return;
  key=imported;
  rawKey=raw;
  if(selected.envelope) sessionStorage.removeItem('room-key:'+selected.id);
}

async function selectRoom(id){
  if (!await canLeaveBoard()) { $('#room-select').value = room.id; return; }
  closeBoard();closePDF();docRequest++;downloadedPDFs.clear();
  const rev=++revision;
  room=rooms.find(r=>r.id===Number(id));
  threadId=null;state=null;key=null;rawKey=null;
  const selected=room;
  try {
    const raw=room.envelope ? await unseal(room.envelope) : sessionStorage.getItem('room-key:'+room.id);
    if(raw) await openRoomKey(selected,raw);
  } catch { toast('Unable to open this classroom. Check your sign-in or saved invitation.'); }
  if(rev!==revision) return;
  $('#room-select').value=room.id;$('#room-title').textContent=room.name;
  $('#breadcrumb').textContent=room.name;
  $('#room-subtitle').textContent=teacher()?'A little guidance. A world of possibility.':'Your next little breakthrough starts here.';
  $('#welcome').hidden=true;$('#dashboard').hidden=false;
  $('#invite').hidden=!teacher();$('#unlock').hidden=!!key;
  openBoard(api,room.id,key,teacher());
  await refresh(true);
  if(!key && rev===revision) unlockModal();
}
on('#room-select','change',e=>selectRoom(e.target.value));

function roomModal(){
  if(!teacher()) return joinModal();
  modal('Create a classroom',`<p class="muted">You’ll get one four-digit passkey to share with your students.</p>
    <form id="room-form"><label>Classroom name<input name="name" required maxlength="100" placeholder="e.g. Mathematics · Year 10"></label>
    <button class="primary" type="submit">Create classroom →</button></form>`);
  bindForm('#room-form',async form=>{
    const raw=newKey(),k=await importKey(raw);
    const result=await api('/rooms','POST',{name:form.elements.name.value,envelope:await seal(raw),
      key_check:await encrypt(k,'tuition-room-key-v1','tuition:key-check')});
    close();await loadRooms(result.id);await inviteModal();
  });
}
on('#room-action','click',roomModal);on('#welcome-action','click',roomModal);

function joinModal(){
  modal('Join your classroom',`<form id="join-form">
    <label>Classroom passkey<input class="passkey" name="passkey" type="text" inputmode="numeric" pattern="[0-9]{4}"
      minlength="4" maxlength="4" autocomplete="off" required placeholder="0000" title="Enter four digits"></label>
    <p class="muted">Enter the four digits from your teacher. Once they approve you, this class opens automatically.</p>
    <p class="error" role="alert"></p><button class="primary" type="submit">Join classroom →</button></form>`);
  bindForm('#join-form',async form=>{
    try {
      const result=await api('/join','POST',{passkey:form.elements.passkey.value});
      if(result.room){close();await loadRooms(result.room);return;}
      modal('Waiting for your teacher',`<div id="pending-access" data-request="${result.request_id}">
        <p>Your request was sent. This classroom will open here when your teacher approves you.</p>
        <p class="muted">You can also close this window and sign in later.</p></div>`);
    } catch(e) {form.querySelector('.error').textContent=e.message;}
  });
}

function unlockModal(){
  if(room.envelope) {
    modal('Classroom access','<p>Sign out and sign in again to restore your classroom access.</p>');
    return;
  }
  if(!teacher()) return joinModal();
  modal('Upgrade your existing classroom',`<p>Import the original invitation once to preserve your encrypted lessons. After that, students only need a four-digit passkey.</p>
    <form id="upgrade-form"><label>Saved invitation (.txt)<input type="file" accept=".txt,text/plain" name="backup"></label>
    <details><summary>Only have the original private key?</summary><label>Paste the saved key<input name="legacy" type="password" autocomplete="off"></label></details>
    <p class="error" role="alert"></p><button type="submit" class="primary">Enable four-digit access</button></form>`);
  bindForm('#upgrade-form',async form=>{
    const backup=form.elements.backup.files[0];
    let raw=form.elements.legacy.value.trim();
    if(backup && backup.size<=8192) raw=(await backup.text()).match(/^Private key:\s*(\S+)/m)?.[1];
    try {
      await openRoomKey(room,raw);
      $('#unlock').hidden=true;openBoard(api,room.id,key,true);
      await refresh(true);await inviteModal();
    } catch(e){form.querySelector('.error').textContent=e.status?e.message:'Choose the original invitation for this classroom or paste its saved key.';}
  });
}
on('#unlock','click',unlockModal);

async function inviteModal(){
  if(!teacher()) return;
  if(!key) return unlockModal();
  modal('Invite students',`<label>Classroom passkey</label><div class="key-box passkey">${esc(room.passkey)}</div>
    <p class="muted">Share these four digits privately. Approve only students you recognize. Names and email addresses are self-reported.</p>
    <h3>Join requests</h3><div id="join-requests">Checking requests…</div><p class="error" id="admit-error" role="alert"></p>`);
  await showRequests();
}
on('#invite','click',inviteModal);

async function showRequests(){
  const box=$('#join-requests'), id=room.id;
  if(!box || box.dataset.busy) return;
  const rows=await api('/rooms/'+id+'/requests');
  if(!box.isConnected || box.dataset.busy || room.id!==id) return;
  const sig=JSON.stringify(rows.map(r=>r.id));
  if(box.dataset.signature===sig) return;
  box.dataset.signature=sig;
  box.innerHTML=rows.map(r=>`<div class="list-item"><div class="item-info"><b>${esc(r.name)}</b><small>${esc(r.email)}</small></div>
    <button class="secondary" data-decline="${r.id}">Decline</button>
    <button class="primary" data-approve="${r.id}">Approve</button></div>`).join('') || '<p class="muted">No requests waiting.</p>';
  box.onclick=async event=>{
    const b=event.target.closest('button');
    if(!b || box.dataset.busy) return;
    const person=rows.find(r=>r.id===Number(b.dataset.approve||b.dataset.decline));
    if(!person || room.id!==id) return;
    box.dataset.busy='1';b.disabled=true;
    try {
      const decision=b.dataset.decline ? {decline:true} :
        {public_key:person.public_key,envelope:await seal(rawKey,person.public_key)};
      await api('/rooms/'+id+'/requests/'+person.id,'POST',decision);
      b.closest('.list-item').remove();
      if(!box.children.length) box.textContent='No requests waiting.';
      await Promise.all([pollAlerts(),refresh(true)]);
    } catch(e){if(box.isConnected) $('#admit-error').textContent=e.message;}
    finally {delete box.dataset.busy;b.disabled=false;}
  };
}

let checkingAccess=false;
setInterval(async()=>{
  if(checkingAccess || !user || document.hidden || !$('#modal').open) return;
  checkingAccess=true;
  try {
    if($('#join-requests')) await showRequests();
    const pending=$('#pending-access');
    if(!pending) return;
    const result=await api('/access/'+pending.dataset.request);
    if(!pending.isConnected || !$('#modal').open) return;
    if(result.room) {close();await loadRooms(result.room);}
    else if(result.status==='declined') modal('Request declined','<p>Check with your teacher before trying again.</p>');
  } catch(e) {toast(e.message);}
  finally {checkingAccess=false;}
},3000);
on('#logout','click',async()=>{if(!await canLeaveBoard())return;await api('/logout','POST',{});closeBoard();sessionStorage.clear();location.reload();});
on('#close-modal','click',close);
on('#privacy','click',()=>modal('Privacy, clearly explained',`<p><b>End-to-end encrypted:</b> whiteboard notes, chat messages, document names and contents, and student submission text/files. Your browser uses AES-256-GCM through Web Crypto. The server stores ciphertext, not the classroom key.</p><p><b>Classroom key:</b> shared with all trusted members. This is classroom-level encryption, not individual recipient encryption. Access controls restrict submissions to their student and teacher. The four-digit passkey lets students request access. Your teacher approves new members. Your account password protects your encrypted keys. Keep it safe because we cannot recover it.</p><p><b>Not end-to-end encrypted:</b> account and member names, classroom names, thread titles, assignments, tests, scores, timestamps, and membership. HTTPS protects these in transit.</p><p><b>Summaries:</b> basic summaries run locally. Optional AI summaries send up to 30,000 characters of decrypted text through this server to Google Gemini only when you select the consent checkbox. Summaries are not saved on the server.</p><p>No camera, microphone, location, notifications, or clipboard permissions are requested. File selection uses the normal upload picker. No software can guarantee absolute security; this app has not received an independent security audit.</p>`));
document.querySelectorAll('.expand').forEach(button=>button.addEventListener('click',()=>{const panel=document.getElementById(button.dataset.panel);const expanded=panel.classList.toggle('expanded');button.textContent=expanded?'×':'⤢';button.setAttribute('aria-label',expanded?'Restore panel':'Expand panel');}));
document.addEventListener('keydown',e=>{if(e.key==='Escape' && !$('dialog[open]'))document.querySelectorAll('.panel.expanded').forEach(p=>{p.classList.remove('expanded');p.querySelector('.expand').textContent='⤢';});});
on('#overview','click',()=>window.scrollTo({top:0,behavior:'smooth'}));
async function readable(payload,kind){if(!key)return '🔒 Unlock your classroom to read this.';try{return await decrypt(key,payload,context(kind));}catch{return 'Unable to decrypt. The classroom key or encrypted content may be incorrect.';}}
let lastState='';
let docRequest=0, refreshRequest=0;
async function refresh(force=false){if(!room)return;const id=room.id,rev=revision,request=++refreshRequest;const data=await api(`/rooms/${id}/state${threadId?'?thread='+threadId:''}`);if(request!==refreshRequest||rev!==revision||id!==room?.id)return;const signature=JSON.stringify(data);if(!force&&lastState===signature)return;lastState=signature;if(state?.thread_id===data.thread_id&&state.messages.length&&data.messages.length&&state.messages[0].id<data.messages[0].id){const combined=new Map([...state.messages,...data.messages].map(m=>[m.id,m]));data.messages=[...combined.values()].sort((a,b)=>a.id-b.id);data.has_older=state.has_older;}state=data;threadId=data.thread_id;$('#thread-select').innerHTML=data.threads.map(t=>`<option value="${t.id}">${esc(t.title)}</option>`).join('');$('#thread-select').value=threadId;$('#member-count').textContent=data.members.length;$('#doc-count').textContent=data.documents.length;$('#task-count').textContent=data.tasks.length;$('#quiz-count').textContent=data.quizzes.length;await Promise.all([renderMessages(),renderDocs()]);renderTasks();renderQuizzes();updateTodos();}
async function renderMessages(){const box=$('#messages');const atBottom=box.scrollTop+box.clientHeight>=box.scrollHeight-60;const html=await Promise.all(state.messages.map(async m=>`<div class="message ${m.user.id===user.id?'mine':''}"><div class="message-meta">${esc(m.user.name)} · ${esc(when(m.created))}</div><div class="bubble">${esc(await readable(m.payload,`chat:${threadId}`))}</div></div>`));box.innerHTML=(state.has_older?'<button id="older" class="text-button">Load older messages ↑</button>':'')+(html.join('')||empty('☏','Your conversation starts here. Say hello!'));if(atBottom)box.scrollTop=box.scrollHeight;if(state.has_older)on('#older','click',async()=>{const older=await api(`/rooms/${room.id}/state?thread=${threadId}&before=${state.messages[0].id}`);state.messages=[...older.messages,...state.messages];state.has_older=older.has_older;await renderMessages();});}
on('#thread-select','change',async e=>{threadId=Number(e.target.value);await refresh(true);$('#messages').scrollTop=$('#messages').scrollHeight;});
on('#new-thread','click',()=>{modal('Start a new conversation',`<p class="muted">Chat threads are shared with everyone in this classroom. Previous conversations stay saved.</p><form id="thread-form"><label>Conversation title<input name="title" required maxlength="100" placeholder="e.g. Questions before the exam"></label><button class="primary" type="submit">Create chat</button></form>`);bindForm('#thread-form',async form=>{const t=await api(`/rooms/${room.id}/threads`,'POST',{title:form.elements.title.value});threadId=t.id;close();await refresh(true);});});
bindForm('#chat-form',async form=>{if(!key){unlockModal();return;}const message=form.elements.message.value.trim();if(!message)return;await api(`/rooms/${room.id}/messages`,'POST',{thread_id:threadId,payload:await encrypt(key,message,context(`chat:${threadId}`))});form.reset();await refresh(true);$('#messages').scrollTop=$('#messages').scrollHeight;});
function validFile(file){if(!/\.(pdf|txt|md|docx)$/i.test(file.name))throw new Error('Choose a PDF, DOCX, TXT, or Markdown document.');if(file.size>2*1024*1024)throw new Error('Please choose a file smaller than 2 MB.');if(!file.size)throw new Error('This file is empty.');}
on('#doc-upload','change',async e=>{try{const file=e.target.files[0];if(!file)return;if(!key){unlockModal();return;}validFile(file);toast('Encrypting and saving your document…');const uploaded = await api(`/rooms/${room.id}/documents`,'POST',{metadata:await encrypt(key,JSON.stringify({name:file.name,size:file.size}),context('metadata')),file:await encrypt(key,new Uint8Array(await file.arrayBuffer()),context('document'))});toast('Document encrypted and saved.');await refresh(true);if (/\.pdf$/i.test(file.name) && state.documents.some(d=>d.id===uploaded.id)) await openDocument(uploaded.id);}finally{e.target.value='';}});
async function renderDocs(){const opened=$('#library-reader').dataset.documentId;
 if (opened && !state.documents.some(d=>d.id===Number(opened))) closePDF();
 const docs=await Promise.all(state.documents.map(async d=>{let metadata={name:'Locked document',size:0};if(key){try{metadata=JSON.parse(await decrypt(key,d.metadata,context('metadata')));}catch{metadata.name='Unable to decrypt document';}}d.decoded=metadata;return `<div class="list-item"><span class="file-icon">${esc(metadata.name.split('.').pop().slice(0,4).toUpperCase())}</span><div class="item-info"><b>${esc(metadata.name)}</b><small>${esc(d.user.name)} · ${metadata.size?Math.ceil(metadata.size/1024)+' KB · ':''}${esc(when(d.created))}</small></div><button class="text-button" data-document="${d.id}">${isPDF(metadata.name)?'PDF options':'Open'}</button></div>`;}));$('#documents').innerHTML=docs.join('')||empty('▤','A fresh shelf. Upload your first learning resource.');$('#documents').querySelectorAll('[data-document]').forEach(b=>b.addEventListener('click',()=>openDocument(Number(b.dataset.document)).catch(e=>toast(e.message))));}
function downloadBlob(blob,name) {
  const url=URL.createObjectURL(blob);
  const link=document.createElement('a');
  link.href=url;
  link.download=name;
  link.hidden=true;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(()=>URL.revokeObjectURL(url),60000);
}

const downloadedPDFs=new Set();
const isPDF=name=>/\.pdf$/i.test(name);
const pdfToken=doc=>'library:'+doc.metadata.iv;
function pdfSteps(container,name,bytes,token,view) {
  const panel=document.createElement('section');
  panel.className='pdf-steps';
  panel.innerHTML=`<strong></strong>
    <div role="status"></div>
    <div class="pdf-buttons">
      <button type="button" class="primary" data-pdf-download>Download PDF ↓</button>
      <button type="button" class="secondary" data-pdf-view disabled>View PDF</button>
    </div>`;
  panel.querySelector('strong').textContent=name;
  const status=panel.querySelector('[role=status]');
  const download=panel.querySelector('[data-pdf-download]');
  const preview=panel.querySelector('[data-pdf-view]');
  status.textContent='Download this PDF first. Then choose View PDF to read it here.';
  function ready(){
    status.textContent='Download requested. You can now view the PDF here or open it from Downloads.';
    download.textContent='Download again ↓';
    download.className='secondary';
    preview.className='primary';
    preview.disabled=false;
  }
  if(downloadedPDFs.has(token)) ready();
  download.onclick=()=>{
    try {
      downloadBlob(new Blob([bytes],{type:'application/pdf'}),name);
      downloadedPDFs.add(token);
      ready();
      preview.focus();
    } catch {
      status.textContent='Unable to start the download. Please retry in your browser.';
    }
  };
  preview.onclick=view;
  container.append(panel);
}

function attachmentControls(container,name,bytes,token) {
  if(isPDF(name)) {
    pdfSteps(container,name,bytes,token,()=>previewAttachment(name,bytes));
    return;
  }
  const button=document.createElement('button');
  button.className='secondary task-download';
  button.type='button';
  button.textContent='Download '+name;
  button.onclick=()=>downloadBlob(new Blob([bytes],{type:'application/octet-stream'}),name);
  container.append(button);
}
async function extractText(bytes,name){
 if(/\.(txt|md)$/i.test(name))return new TextDecoder().decode(bytes).slice(0,100000);
 if(/\.pdf$/i.test(name)){const pdf=await readPDF(bytes);try{let text='';for(let i=1;i<=Math.min(pdf.numPages,100)&&text.length<100000;i++){const page=await pdf.getPage(i);const content=await page.getTextContent();text+=content.items.map(x=>x.str||'').join(' ')+'\n';}return text;}finally{await pdf.destroy();}}
 if(/\.docx$/i.test(name)){await loadMammoth();return (await window.mammoth.extractRawText({arrayBuffer:bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)})).value.slice(0,100000);}
 throw new Error('This document type cannot be summarized.');
}
let mammothReady;
function loadMammoth(){return mammothReady??=new Promise((resolve,reject)=>{const s=document.createElement('script');s.src='/static/vendor/mammoth.browser.min.js';s.onload=resolve;s.onerror=()=>{mammothReady=null;reject(new Error('Document reader is unavailable. Please try again.'));};document.head.append(s);});}
function basicSummary(text){const sentences=text.replace(/\s+/g,' ').match(/[^.!?]+[.!?]+|[^.!?]+$/g)||[];const words=text.toLowerCase().match(/[a-z]{4,}/g)||[];const stop=new Set(['that','this','with','from','have','were','they','their','which','there','when','will','been','into','about','your','these','would']);const frequency={};words.forEach(w=>{if(!stop.has(w))frequency[w]=(frequency[w]||0)+1;});const ranked=sentences.map((s,i)=>({s:s.trim(),i,score:(s.toLowerCase().match(/[a-z]{4,}/g)||[]).reduce((n,w)=>n+(frequency[w]||0),0)/Math.sqrt(s.length||1)})).filter(x=>x.s.length>20);const selected=ranked.sort((a,b)=>b.score-a.score).slice(0,5).sort((a,b)=>a.i-b.i);return 'PRIVATE BASIC SUMMARY · selected sentences, not generative AI\n\n'+(selected.length?selected.map(x=>'• '+x.s).join('\n\n'):text.slice(0,1500));}
async function openDocument(id) {
  if(!key){unlockModal();return;}
  const request=++docRequest;
  const doc=state.documents.find(d=>d.id===id);
  if(!doc?.decoded) return;
  const name=doc.decoded.name;
  const scope=context('document');
  modal(name,'<p id="preparing-document" role="status">Preparing your document…</p>');
  const preparing=$('#preparing-document');
  let bytes;
  try {
    const payload=await api('/documents/'+id);
    if(request!==docRequest || !user) return;
    bytes=await decrypt(key,payload,scope,true);
  } catch(e) {
    if(preparing.isConnected) preparing.textContent=e.status?e.message:'Unable to decrypt this file. Sign in again or ask for a fresh upload.';
    return;
  }
  if(request!==docRequest || !user || !$('#modal').open || !preparing.isConnected) return;
  if(!state.documents.some(d=>d.id===id)){close();return;}
  documentActions(doc,bytes);
}
function documentActions(doc,bytes) {
 const id=doc.id;
 modal(doc.decoded.name,`<p class="muted">Encrypted and saved · ${Math.ceil(bytes.length/1024)} KB</p><div id="library-pdf-steps"></div><div class="modal-actions"><button id="download-doc" class="secondary" ${isPDF(doc.decoded.name)?'hidden':''}>Download document ↓</button><button id="basic-summary" class="primary">Private basic summary</button>${teacher()||doc.user.id===user.id?'<button id="delete-doc" class="text-button danger">Delete</button>':''}</div><label class="check-label"><input id="ai-consent" type="checkbox" ${aiAvailable?'':'disabled'}><span>I agree to send up to 30,000 characters of decrypted document text through this server to Google Gemini for AI summarization. ${aiAvailable?'':'AI is not configured by the host yet.'}</span></label><button id="ai-summary" class="secondary" disabled>✦ Generate AI study notes</button><div class="notice">Private summaries stay in this browser. Scanned PDFs need selectable text. For large documents, only the first 100 pages / 100,000 characters are read.</div><div id="summary-output" class="summary-output" aria-live="polite"></div>`);
 if(isPDF(doc.decoded.name)) {
   pdfSteps($('#library-pdf-steps'),doc.decoded.name,bytes,pdfToken(doc),()=>{
     close();
     if($('#reader-dialog').open) return;
     previewPDF(id,doc.decoded.name,bytes,()=>documentActions(doc,bytes));
   });
 } else on('#download-doc','click',()=>downloadBlob(new Blob([bytes],{type:'application/octet-stream'}),doc.decoded.name));
 let text;async function getText(){text??=await extractText(bytes,doc.decoded.name);if(!text.trim())throw new Error('No readable text found. Scanned PDFs need OCR before uploading.');return text;}
 on('#basic-summary','click',async e=>{e.target.disabled=true;$('#summary-output').textContent='Reading your document privately…';try{$('#summary-output').textContent=basicSummary(await getText());}catch(error){$('#summary-output').textContent=error.message;}finally{e.target.disabled=false;}});
 on('#ai-consent','change',e=>$('#ai-summary').disabled=!e.target.checked);
 on('#ai-summary','click',async e=>{e.target.disabled=true;$('#summary-output').textContent='Creating AI study notes…';try{const result=await api(`/rooms/${room.id}/summarize`,'POST',{consent:$('#ai-consent').checked,text:(await getText()).slice(0,30000)});$('#summary-output').textContent='AI STUDY NOTES · review for accuracy\n\n'+result.summary;}catch(error){$('#summary-output').textContent=error.message;}finally{e.target.disabled=!$('#ai-consent')?.checked;}});
 if($('#delete-doc'))on('#delete-doc','click',()=>confirmDelete('Delete this document?',async()=>{await api(`/documents/${id}`,'DELETE');close();await refresh(true);}));
}
function confirmDelete(title,action){modal(title,'<p>This permanently deletes the saved record and any related submissions or results. This cannot be undone.</p><button class="primary" id="confirm-delete">Delete permanently</button>');on('#confirm-delete','click',action);}
function renderTasks() {
  const total = state.members.filter(m => m.role === 'student').length;
  $('#tasks').innerHTML = state.tasks.map(task => {
    const count = task.submissions.length;
    const done = teacher() ? total > 0 && count === total : count > 0;
    const label = teacher() ? `${count} of ${total} submitted` : done ? 'Submitted' : 'To do';
    const action = teacher() ? 'Manage' : done ? 'View solution' : 'Add solution';
    return `<article class="task-card">
      <div class="task-status">
        <span class="task-badge ${done ? 'complete' : ''}">${done ? '✓ ' : ''}${label}</span>
        <span>Due ${esc(task.due)}</span>
      </div>
      <h3>${esc(task.title)}</h3>
      ${task.description ? `<p>${esc(task.description.slice(0,160))}${task.description.length>160?'…':''}</p>` : ''}
      <div class="card-actions">
        <span>${task.attachment ? 'Document attached' : teacher() ? 'Written task' : done ? 'Saved' : 'Text or document'}</span>
        <button class="${teacher() || done ? 'secondary' : 'primary'}" data-task="${task.id}">${action} →</button>
      </div>
    </article>`;
  }).join('') || empty('☰', teacher() ? 'Add a task with instructions or a document.' : 'Your teacher’s tasks will appear here.');
}
on('#tasks','click', e => {
  const button = e.target.closest('[data-task]');
  if (button) taskModal(Number(button.dataset.task));
});

function taskFileField(label) {
  return `<label>${label}<input type="file" name="file" accept=".pdf,.txt,.md,.docx"></label>
    <small class="task-hint">PDF, DOCX, TXT or Markdown · up to 2 MB</small>`;
}

// Keep validation and upload failures visible inside the open dialog.
function taskForm(selector, save) {
  bindForm(selector, async form => {
    const error = form.querySelector('[role=alert]');
    error.textContent = '';
    try { await save(form); }
    catch (err) { error.textContent = err.message; }
  });
}

function taskEditor(task) {
  modal(task ? 'Edit assignment' : 'Add assignment', `<form id="task-form">
    <label>Title<input name="title" required maxlength="160" value="${esc(task?.title)}"></label>
    <p class="muted">Write instructions, attach a document, or do both.</p>
    <label>Instructions<textarea name="description" maxlength="10000" placeholder="What should students do?">${esc(task?.description)}</textarea></label>
    ${task?.attachment ? '<label class="check-label"><input type="checkbox" name="remove">Remove the current document</label>' : ''}
    ${taskFileField(task?.attachment ? 'Replace document' : 'Attach document')}
    <label>Due date<input name="due" type="date" required value="${esc(task?.due)}"></label>
    <p class="error" role="alert"></p>
    <button class="primary" type="submit">Save assignment</button>
  </form>`);
  taskForm('#task-form', async form => {
    const fields = form.elements;
    const data = {title: fields.title.value, description: fields.description.value.trim(), due: fields.due.value};
    const file = fields.file.files[0];
    if (file) {
      if (!key) throw new Error('Unlock the classroom before attaching a document.');
      validFile(file);
      const metadata = await encrypt(key, JSON.stringify({name:file.name, size:file.size}), context('task-metadata'));
      const content = await encrypt(key, new Uint8Array(await file.arrayBuffer()), context('task-document'));
      data.attachment = {metadata, file:content};
    } else if (fields.namedItem('remove')?.checked) {
      data.attachment = null;
    }
    if (!data.description && !file && (!task?.attachment || data.attachment === null)) {
      throw new Error('Write instructions or attach a document.');
    }
    await api(`/rooms/${room.id}/tasks${task ? '/'+task.id : ''}`, task ? 'PUT' : 'POST', data);
    close();
    await refresh(true);
  });
}
on('#add-task','click',()=>taskEditor());

async function showTaskFile(task,container) {
  if(!key){container.textContent='Unlock the classroom to download this document.';return;}
  const rev=revision;
  try {
    const metadata=JSON.parse(await decrypt(key,task.attachment,context('task-metadata')));
    const payload=await api('/tasks/'+task.id+'/attachment');
    if(!container.isConnected || rev!==revision) return;
    const bytes=await decrypt(key,payload,context('task-document'),true);
    container.replaceChildren();
    attachmentControls(container,metadata.name,bytes,'task:'+task.attachment.iv);
  } catch(e) {
    container.textContent=e.status?e.message:'Could not open this document. Reopen the task and try again.';
  }
}

async function showSolution(task, submission, container) {
  if (!key) {
    container.textContent = 'Unlock the classroom to view this solution.';
    return;
  }
  container.textContent = 'Opening solution…';
  try {
    const payload = await api(`/submissions/${submission.id}`);
    const data = JSON.parse(await decrypt(key, payload, context(`submission:${task.id}:${submission.user.id}`)));
    container.textContent = '';
    if (data.text) {
      const text = document.createElement('p');
      text.textContent = data.text;
      container.append(text);
    }
    if (data.attachment) {
      attachmentControls(container,data.attachment.name,base64ToBytes(data.attachment.data),'solution:'+payload.iv);
    }
  } catch { container.textContent = 'Could not load this solution. Check the classroom key and try again.'; }
}

function showSubmissions(task) {
  const list = $('#submission-list');
  for (const submission of task.submissions) {
    const row = document.createElement('details');
    row.className = 'submission-row';
    row.innerHTML = `<summary><b>${teacher() ? esc(submission.user.name) : 'Your solution'}</b>
      <span class="task-badge complete">✓ Submitted</span>
      <small>${esc(when(submission.created))}</small></summary><div class="solution-content"></div>`;
    const content = row.querySelector('.solution-content');
    row.ontoggle = () => {
      if (row.open && !content.hasChildNodes()) showSolution(task, submission, content);
    };
    row.open = task.submissions.length === 1;
    list.append(row);
  }
  if (teacher()) {
    const submitted = new Set(task.submissions.map(s => s.user.id));
    const pending = state.members.filter(m => m.role === 'student' && !submitted.has(m.id));
    for (const student of pending) {
      const row = document.createElement('div');
      row.className = 'submission-row';
      row.innerHTML = `<b>${esc(student.name)}</b> <span class="task-badge">To do</span>`;
      list.append(row);
    }
    if (!list.children.length) list.textContent = 'No students have joined yet.';
  }
}

function taskModal(id) {
  const task = state.tasks.find(t => t.id === id);
  const submitted = task.submissions.length > 0;
  const studentForm = `<form id="submission-form">
    <h3>${submitted ? 'Replace your solution' : 'Your solution'}</h3>
    <p class="muted">Type your answer, upload a document, or do both.</p>
    <label>Answer<textarea name="text" maxlength="10000" placeholder="Write your solution here…"></textarea></label>
    ${taskFileField('Upload solution')}
    ${submitted ? '<p class="notice">Submitting again replaces your previous answer and file.</p>' : ''}
    <p class="error" role="alert"></p>
    <button type="submit" class="primary">${submitted ? 'Replace solution' : 'Submit solution'}</button>
  </form>`;
  modal(task.title, `
    <span class="tag">Due ${esc(task.due)}</span>
    <p class="summary-output task-instructions">${esc(task.description)}</p>
    ${task.attachment ? '<div id="task-file">Opening document…</div>' : ''}
    ${teacher() ? `<div class="modal-actions">
      <button id="edit-task" class="secondary">Edit assignment</button>
      <button id="delete-task" class="text-button danger">Delete</button>
    </div><h3 class="submission-heading">Student solutions</h3>` : ''}
    <div id="submission-list"></div>
    ${teacher() ? '' : key ? studentForm : '<button class="primary" id="unlock-task">Unlock to submit</button>'}
  `);
  if (task.attachment) showTaskFile(task, $('#task-file'));
  showSubmissions(task);
  if (teacher()) {
    on('#edit-task','click',()=>taskEditor(task));
    on('#delete-task','click',()=>confirmDelete('Delete this assignment?', async()=>{
      await api(`/tasks/${id}`, 'DELETE');
      close();
      await refresh(true);
    }));
  } else if (!key) {
    on('#unlock-task','click',unlockModal);
  } else {
    taskForm('#submission-form', async form => {
      const text = form.elements.text.value.trim();
      const file = form.elements.file.files[0];
      if (!text && !file) throw new Error('Type an answer or upload a document before submitting.');
      let attachment = null;
      if (file) {
        validFile(file);
        attachment = {name:file.name, data:bytesToBase64(new Uint8Array(await file.arrayBuffer()))};
      }
      const payload = await encrypt(key, JSON.stringify({text,attachment}), context(`submission:${id}:${user.id}`));
      await api(`/tasks/${id}/submit`, 'POST', payload);
      close();
      toast('✓ Solution submitted');
      await refresh(true);
    });
  }
}
function renderQuizzes(){$('#quizzes').innerHTML=state.quizzes.map(q=>`<article class="quiz-card"><div class="card-top"><div><h3>${esc(q.title)}</h3><p>${q.questions.length} questions · One attempt · Instant score</p></div><span class="panel-icon yellow">✦</span></div><div class="card-actions"><span class="tag ${q.attempts.length?'done':''}">${teacher()?q.attempts.length+' completed':q.attempts.length?'Score: '+q.attempts[0].score+'/'+q.attempts[0].total:'Ready when you are'}</span><button class="secondary" data-quiz="${q.id}">${teacher()?'Manage test →':q.attempts.length?'View result →':'Start test →'}</button></div></article>`).join('')||empty('✦',teacher()?'Turn a lesson into a little knowledge check.':'Your next knowledge check will appear here.');$('#quizzes').querySelectorAll('[data-quiz]').forEach(b=>b.addEventListener('click',()=>quizModal(Number(b.dataset.quiz))));}
function questionEditor(q={},index=0){return `<div class="question"><div class="question-head"><b>Question</b><button type="button" class="text-button danger remove-question">Remove</button></div><label>Question text<input class="question-prompt" required maxlength="2000" value="${esc(q.prompt)}"></label>${[0,1,2,3].map(i=>`<label>Option ${i+1}<input class="question-option" required maxlength="500" value="${esc(q.options?.[i])}"></label>`).join('')}<label>Correct answer<select class="question-answer">${[0,1,2,3].map(i=>`<option value="${i}" ${q.answer===i?'selected':''}>Option ${i+1}</option>`).join('')}</select></label></div>`;}
function quizEditor(quiz){modal(quiz?'Edit knowledge check':'Create a knowledge check',`<form id="quiz-form"><label>Test title<input name="title" required maxlength="160" value="${esc(quiz?.title)}"></label><div id="question-list">${(quiz?.questions||[{}]).map(questionEditor).join('')}</div><button id="add-question" class="secondary" type="button">＋ Add question</button><button class="primary" type="submit">Save test</button></form>`);on('#add-question','click',()=>{if($('#question-list').children.length>=30)throw new Error('Maximum 30 questions.');$('#question-list').insertAdjacentHTML('beforeend',questionEditor());});on('#question-list','click',e=>{if(e.target.classList.contains('remove-question')){if($('#question-list').children.length===1)throw new Error('Keep at least one question.');e.target.closest('.question').remove();}});bindForm('#quiz-form',async f=>{const questions=[...f.querySelectorAll('.question')].map(el=>({prompt:el.querySelector('.question-prompt').value,options:[...el.querySelectorAll('.question-option')].map(o=>o.value),answer:Number(el.querySelector('.question-answer').value)}));await api(`/rooms/${room.id}/quizzes${quiz?'/'+quiz.id:''}`,quiz?'PUT':'POST',{title:f.elements.title.value,questions});close();await refresh(true);});}
on('#add-quiz','click',()=>quizEditor());
function quizModal(id){const quiz=state.quizzes.find(q=>q.id===id);if(teacher()){modal(quiz.title,`<p>${quiz.questions.length} questions · ${quiz.attempts.length} completed</p><div class="modal-actions"><button id="edit-quiz" class="secondary" ${quiz.attempts.length?'disabled':''}>Edit test</button><button id="delete-quiz" class="text-button danger">Delete</button></div>${quiz.attempts.length?'<p class="notice">Editing is locked after the first submission to keep grading consistent.</p>':''}<h3>Results</h3>${quiz.attempts.map(a=>`<div class="list-item"><div class="item-info"><b>${esc(a.user.name)}</b><small>${esc(when(a.created))}</small></div><b>${a.score} / ${a.total}</b></div>`).join('')||empty('✦','No attempts yet.')}<h3>Answer key</h3>${quiz.questions.map((q,i)=>`<p>${i+1}. ${esc(q.prompt)}<br><b>${esc(q.options[q.answer])}</b></p>`).join('')}`);on('#edit-quiz','click',()=>quizEditor(quiz));on('#delete-quiz','click',()=>confirmDelete('Delete this test?',async()=>{await api(`/quizzes/${id}`,'DELETE');close();await refresh(true);}));return;}
 if(quiz.attempts.length){const a=quiz.attempts[0];modal(quiz.title,`<div class="result-score">${a.score}<small> / ${a.total}</small></div><p class="muted">Your result is saved and visible to your teacher. Keep practicing!</p>`);return;}
 modal(quiz.title,`<p class="notice">Choose one answer per question. You can submit this test once. Closing the window before submitting discards your selections.</p><form id="attempt-form">${quiz.questions.map((q,i)=>`<fieldset class="question"><legend>${i+1}. ${esc(q.prompt)}</legend>${q.options.map((o,j)=>`<label class="option"><input type="radio" required name="q${i}" value="${j}"><span>${esc(o)}</span></label>`).join('')}</fieldset>`).join('')}<button class="primary" type="submit">Submit answers →</button></form>`);bindForm('#attempt-form',async f=>{const result=await api(`/quizzes/${id}/attempt`,'POST',{answers:quiz.questions.map((_,i)=>Number(new FormData(f).get('q'+i)))});await refresh(true);modal('A little progress, made.',`<div class="result-score">${result.score}<small> / ${result.total}</small></div><p>Your result has been saved. Your teacher can see how you did.</p>`);});
}
const inbox = $('#inbox');
let listing, completed = false, alerts = [], lastAlert, alertRequest = 0;
const kindName = {chat:'Chat',task:'Assignment',quiz:'Test',access:'Join request'};
function resetInbox() {
  inbox.close();
  alerts=[];
  lastAlert=undefined;
  alertRequest++;
  $('#inbox-content').replaceChildren();
  $('#open-todos').hidden=true;
  $('#unread').hidden=true;
}
function todoItems() {
  const total = teacher() ? state.members.filter(m=>m.role==='student').length : 1;
  return [...state.tasks.map(t=>({...t,kind:'task',count:t.submissions.length})),
    ...state.quizzes.map(q=>({...q,kind:'quiz',count:q.attempts.length}))]
    .map(item=>({...item,done:total>0 && item.count===total,total}))
    .sort((a,b)=>(a.due||'9999').localeCompare(b.due||'9999') || b.id-a.id);
}
function updateTodos() {
  const items = todoItems();
  const pending = items.filter(i=>!i.done).length;
  $('#open-todos').hidden=false;
  $('#todo-count').textContent=pending;
  if (listing!=='todo' || !inbox.open) return;
  const today = new Date();
  const localDay = new Date(today.getTime()-today.getTimezoneOffset()*60000).toISOString().slice(0,10);
  const rows = items.filter(item=>item.done===completed).map(item=>{
    const due = item.due ? (item.due<localDay && !item.done?'Overdue · ':'Due ')+item.due : 'MCQ test';
    const status = teacher() ? item.count+' of '+item.total+' submitted' : item.done ? 'Submitted' : 'Open';
    return `<button class="activity-row" data-kind="${item.kind}" data-target="${item.id}">
        <span class="activity-symbol ${item.done?'finished':''}">${item.done?'✓':'○'}</span>
        <span><small>${kindName[item.kind]} · ${esc(due)}</small><strong>${esc(item.title)}</strong></span>
        <span>${status} ›</span></button>`;
  });
  $('#inbox-content').innerHTML=`<div class="tabs">
    <button data-tab="pending" class="${!completed?'selected':''}">To do (${pending})</button>
    <button data-tab="done" class="${completed?'selected':''}">Completed (${items.length-pending})</button></div>
    ${rows.join('') || empty('✓',completed?'No completed work yet.':'All caught up.')}`;
}
function renderAlerts() {
  if (!inbox.open || listing!=='alerts') return;
  const rows=alerts.map(a=>`<button class="activity-row ${a.seen?'':'unseen'}" data-notice="${a.id}">
      <span class="activity-symbol">${a.seen?'':'●'}</span>
      <span><small>${esc(a.classroom)} · ${kindName[a.kind]} · ${esc(when(a.created))}</small>
      <strong>${esc(a.label)}</strong></span><span>›</span></button>`);
  $('#inbox-content').innerHTML=rows.length?
    '<button class="text-button" id="read-all">Mark all as read</button>'+rows.join(''):
    empty('◇','New messages, assignments and tests will appear here.');
}
async function pollAlerts() {
  if (!user || document.hidden) return;
  const request=++alertRequest;
  const data=await api('/notifications');
  if(request!==alertRequest) return;
  const newest=data.items[0]?.id || 0;
  if(lastAlert!==undefined && newest>lastAlert && !data.items[0].seen) {
    toast(data.items[0].classroom+' · '+data.items[0].label);
  }
  lastAlert=newest;
  $('#unread').hidden=!data.unread;
  $('#unread').textContent=data.unread;
  if(JSON.stringify(alerts)!==JSON.stringify(data.items)) {
    alerts=data.items;
    renderAlerts();
  }
}
function openList(type) {
  listing=type;
  completed=false;
  $('#inbox-title').textContent=type==='todo'?'Assignments & tests':'Notifications';
  inbox.showModal();
  if(type==='todo') updateTodos();
  else {renderAlerts();pollAlerts().catch(e=>toast(e.message));}
}
on('#open-todos','click',()=>openList('todo'));
on('#open-alerts','click',()=>openList('alerts'));
on('#inbox-close','click',()=>inbox.close());
on('#inbox-content','click',async e=>{
  const button=e.target.closest('button');
  if (!button) return;
  if (button.dataset.tab) { completed=button.dataset.tab==='done';updateTodos();return; }
  if (button.id==='read-all') {
    await api('/notifications/read','POST',{id:alerts[0].id,through:true});
    await pollAlerts();
    return;
  }
  const notice=alerts.find(a=>a.id===Number(button.dataset.notice));
  const {kind,target}=notice || button.dataset;
  const id=Number(target);
  inbox.close();
  if (notice && !notice.seen) {
    await api('/notifications/read','POST',{id:notice.id});
    await pollAlerts();
  }
  if (notice && room?.id!==notice.room) {
    if (!rooms.some(r=>r.id===notice.room)) rooms=await api('/rooms');
    await selectRoom(notice.room);
    if(room.id!==notice.room) return;
  }
  if(kind==='access') return inviteModal();
  if(kind==='chat') threadId=id;
  await refresh(true);
  if(kind==='chat') {
    $('#chat-panel').scrollIntoView({block:'center'});
    $('#messages').scrollTop=$('#messages').scrollHeight;
    if(key) $('#chat-form input').focus({preventScroll:true});
  } else if ((kind==='task'?state.tasks:state.quizzes).some(i=>i.id===id)) {
    if ($('#modal').open && !key) {
      $('#modal').addEventListener('close',()=>{if (key) kind==='task'?taskModal(id):quizModal(id);},{once:true});
    } else if(kind==='task') taskModal(id);
    else quizModal(id);
  } else toast('This item is no longer available.');
});
setInterval(()=>pollAlerts().catch(()=>{}),6000);
document.addEventListener('visibilitychange',()=>pollAlerts().catch(()=>{}));
async function init(){
  const data=await api('/session');csrf=data.csrf;aiAvailable=data.ai_available;
  if(data.user && await restoreIdentity(data.user.id)){user=data.user;await start();}
  else if(data.user) $('#auth-description').textContent='Sign in again to open your encrypted classrooms.';
}
init().catch(e=>toast(e.message));
setInterval(async()=>{if(!user||!room||document.hidden||polling||$('#modal').open)return;polling=true;try{await refresh();$('#connection').textContent='● Connected';}catch{$('#connection').textContent='○ Reconnecting…';}finally{polling=false;}},6000);
