const dock = document.querySelector('#library-reader');
const dialog = document.querySelector('#reader-dialog');
let current, popup;

export async function readPDF(bytes) {
  const lib = await import('./vendor/pdf.mjs');
  lib.GlobalWorkerOptions.workerSrc = '/static/vendor/pdf.worker.mjs';
  const loading = lib.getDocument({data:bytes.slice(),isEvalSupported:false});
  loading.onPassword = () => loading.destroy();
  return loading.promise;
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
    <div class="pdf-paper" tabindex="0"><canvas role="img"></canvas><p hidden role="alert"></p></div>`;
  const button = action => root.querySelector('[data-action="'+action+'"]');
  const area = root.querySelector('.pdf-paper');
  const label = root.querySelector('.page-tools span');
  const canvas = area.querySelector('canvas');
  const error = area.querySelector('p');
  root.querySelector('strong').textContent = name;
  root.querySelector('strong').title = name;
  button('summary').hidden = !summary;
  button('summary').onclick = summary || null;
  button('expand').hidden = !inline;
  let pdf, renderTask, page=1, zoom=1, revision=0, disposed=false, width;
  function failed() {
    canvas.hidden = true;
    error.hidden = false;
    error.textContent = 'Unable to preview this page. Try downloading the original PDF to open it locally.';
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
      canvas.setAttribute('aria-label',name+' · page '+page+' of '+pdf.numPages);
      renderTask = sheet.render({canvasContext:canvas.getContext('2d'),viewport});
      await renderTask.promise;
    } catch (e) {
      if (!disposed && requested===revision && e.name!=='RenderingCancelledException') failed();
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
  readPDF(bytes).then(file=>{
    if (disposed) return file.destroy();
    pdf=file;
    return render();
  }).catch(failed);
  return {root,restore(){dock.replaceChildren(root);button('expand').textContent='Full view ⤢';},
    dispose(){disposed=true;observer.disconnect();renderTask?.cancel();pdf?.destroy();root.remove();}};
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
  dock.scrollIntoView({block:'nearest'});
}

export function previewAttachment(name,bytes) {
  popup=reader(name,bytes,null,false);
  dialog.replaceChildren(popup.root);
  dialog.showModal();
}
