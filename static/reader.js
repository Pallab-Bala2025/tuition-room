const dock = document.querySelector('#library-reader');
const dialog = document.querySelector('#reader-dialog');
let current, popup;

export async function readPDF(bytes, onPassword, signal) {
  const lib = await import('./vendor/pdf.mjs?v=5.4.624-compat');
  const base = '/static/vendor/';
  lib.GlobalWorkerOptions.workerSrc = base+'pdf.worker.mjs?v=5.4.624-compat';
  if (signal?.aborted) throw new Error('Closed PDF.');
  const loading = lib.getDocument({
    data:bytes.slice(), isEvalSupported:false, cMapPacked:true, cMapUrl:base+'cmaps/',
    wasmUrl:base+'wasm/', standardFontDataUrl:base+'standard_fonts/', iccUrl:base+'iccs/'
  });
  if(onPassword) loading.onPassword=onPassword;
  const cancel=()=>loading.destroy().catch(()=>{});
  signal?.addEventListener('abort',cancel,{once:true});
  try { return await loading.promise; }
  catch(e) {
    cancel();
    if(e.name==='PasswordException') throw new Error('This file needs a password. Choose View PDF to open it.');
    throw e;
  } finally {signal?.removeEventListener('abort',cancel);}
}

function reader(name, bytes, summary, inline) {
  const root = document.createElement('div');
  root.className = 'reader';
  root.innerHTML = `<div class="reader-title"><strong></strong>
    <button class="text-button" data-action="summary">Summary &amp; file</button>
    <button data-action="expand" class="secondary">Full view ⤢</button>
    <button data-action="close" class="icon-button" aria-label="Close PDF">×</button></div>
    <div class="page-tools">
      <button data-action="prev" aria-label="Previous page" disabled>‹</button>
      <span aria-live="polite">Loading…</span>
      <button data-action="next" aria-label="Next page" disabled>›</button>
      <button data-action="minus" aria-label="Zoom out">−</button>
      <button data-action="fit" aria-label="Fit to width">Fit</button>
      <button data-action="plus" aria-label="Zoom in">+</button>
    </div>
    <div class="pdf-paper" tabindex="0">
      <form class="pdf-password" hidden>
        <label>This file requires its own PDF password<input type="password" autocomplete="off" required></label>
        <small role="alert"></small><button class="primary" type="submit">Open PDF</button>
      </form>
      <canvas role="img" hidden></canvas><p hidden role="alert"></p></div>`;
  const button = action => root.querySelector('[data-action="'+action+'"]');
  const area = root.querySelector('.pdf-paper');
  const label = root.querySelector('.page-tools span');
  const canvas = area.querySelector('canvas');
  const error = area.querySelector('p');
  const controller = new AbortController();
  const password = area.querySelector('form');
  function unlock(update,reason) {
    if(disposed) return;
    label.textContent='Protected PDF';
    password.hidden=false;
    password.querySelector('small').textContent=reason===2?'Incorrect password. Try again.':'';
    const input=password.querySelector('input');
    input.focus();
    password.onsubmit=e=>{
      e.preventDefault();
      const value=input.value;
      input.value='';
      password.hidden=true;
      label.textContent='Loading…';
      update(value);
    };
  }
  root.querySelector('strong').textContent = name;
  root.querySelector('strong').title = name;
  button('summary').hidden = !summary;
  button('summary').onclick = summary || null;
  button('expand').hidden = !inline;
  let pdf, renderTask, page=1, zoom=1, revision=0, disposed=false, width;
  function failed(e) {
    if(disposed) return;
    canvas.hidden = true;
    password.hidden = true;
    error.hidden = false;
    error.textContent = e?.name==='InvalidPDFException'
      ? 'This file is damaged or is not a valid PDF. Ask the uploader for a new copy.'
      : 'Preview unavailable. Open the PDF in your Downloads folder or try again with an updated browser.';
    if (!pdf) label.textContent = 'Preview unavailable';
  }
  async function render() {
    if (!pdf || disposed || !area.clientWidth) return;
    const requested=++revision;
    renderTask?.cancel();
    error.hidden = true;
    button('prev').disabled = page===1;
    button('next').disabled = page===pdf.numPages;
    label.textContent = page+' / '+pdf.numPages;
    button('minus').disabled = zoom<=0.5;
    button('plus').disabled = zoom>=3;
    button('fit').textContent = zoom===1 ? 'Fit' : Math.round(zoom*100)+'%';
    try {
      const sheet = await pdf.getPage(page);
      if (disposed || requested!==revision) return;
      const base = sheet.getViewport({scale:1});
      const cssWidth = Math.max(100,area.clientWidth-24)*zoom;
      const scale = Math.min(cssWidth*Math.min(devicePixelRatio,2)/base.width,
          Math.sqrt(8000000/(base.width*base.height)),8192/Math.max(base.height,base.width));
      const viewport = sheet.getViewport({scale});
      canvas.hidden = false;
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      canvas.style.width = Math.round(cssWidth)+'px';
      renderTask = sheet.render({canvasContext:canvas.getContext('2d'),viewport});
      await renderTask.promise;
      if (!disposed && requested===revision) canvas.setAttribute('aria-label',name+' · page '+page+' of '+pdf.numPages);
    } catch (e) {
      if (!disposed && requested===revision && e.name!=='RenderingCancelledException') failed(e);
    }
  }
  function move(delta) {
    page += delta;
    area.scrollTo(0,0);
    render();
  }
  button('prev').onclick = () => move(-1);
  button('next').onclick = () => move(1);
  button('plus').onclick = () => {zoom+=0.25;render();};
  button('minus').onclick = () => {zoom-=0.25;render();};
  button('fit').onclick = () => {zoom=1;render();};
  button('expand').onclick = () => {
    if(dialog.open) dialog.close();
    else { dialog.replaceChildren(root); button('expand').textContent='Restore';dialog.showModal(); }
  };
  button('close').onclick = () => inline ? closePDF() : dialog.close();
  const observer = new ResizeObserver(()=>{
    if (area.clientWidth !== width) { width=area.clientWidth; render(); }
  });
  observer.observe(area);
  readPDF(bytes,unlock,controller.signal).then(file=>{
    if (disposed) return file.destroy();
    pdf=file;
    return render();
  }).catch(failed);
  return {root,restore(){dock.replaceChildren(root);button('expand').textContent='Full view ⤢';},
    dispose(){disposed=true;controller.abort();observer.disconnect();renderTask?.cancel();pdf?.destroy();root.remove();}};
}

dialog.addEventListener('close',()=>{
  if (popup) {popup.dispose();popup=null;}
  else if(current && dialog.contains(current.root)) current.restore();
});
export function closePDF() {
  if (dialog.open) dialog.close();
  current?.dispose();
  current=null;
  dock.hidden=true;
  delete dock.dataset.documentId;
}

export function previewPDF(id,name,bytes,summary) {
  closePDF();
  dock.hidden=false;
  dock.dataset.documentId=id;
  current=reader(name,bytes,summary,true);
  current.restore();
  dock.scrollIntoView({block:'center'});
}

export function previewAttachment(name,bytes) {
  popup=reader(name,bytes,null,false);
  dialog.replaceChildren(popup.root);
  dialog.showModal();
}
