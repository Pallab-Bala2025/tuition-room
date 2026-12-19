const $ = id => document.getElementById(id);
const canvas = $('ink-canvas');
const ctx = canvas.getContext('2d');
const prefix = '\u0000tuition-board-v2:';

export function createDrawing(changed) {
  const listeners = new AbortController();
  const listen = (node,type,fn) => node.addEventListener(type,fn,{signal:listeners.signal});
  let strokes = [], points = 0, active, pointer, editable = false, visible = false, erase = false;

  function display(show) {
    visible = show;
    $('draw-toggle').hidden = !editable;
    $('draw-toggle').textContent = show ? 'Hide drawing' : '✎ Draw';
    $('draw-toggle').setAttribute('aria-pressed',String(show));
    $('ink-tools').hidden = !editable;
    $('sketch').hidden = !show;
    canvas.classList.toggle('editable', editable);
    $('undo-stroke').disabled = $('clear-ink').disabled = !strokes.length;
  }

  function tool(isEraser) {
    erase = isEraser;
    $('pen').setAttribute('aria-pressed',String(!erase));
    $('eraser').setAttribute('aria-pressed',String(erase));
  }
  function draw(stroke, start=2) {
    const {path,width,color} = stroke;
    ctx.globalCompositeOperation = color ? 'source-over' : 'destination-out';
    ctx.strokeStyle = color || '#000';
    ctx.lineWidth = width;
    ctx.lineCap = ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(path[start-2],path[start-1]);
    if (path.length === 2) ctx.lineTo(path[0]+0.01,path[1]);
    for (let i=start; i<path.length; i+=2) ctx.lineTo(path[i],path[i+1]);
    ctx.stroke();
  }
  function repaint() {
    ctx.clearRect(0,0,canvas.width,canvas.height);
    points = 0;
    for (const stroke of strokes) {
      draw(stroke);
      points += stroke.path.length/2;
    }
    $('ink-limit').textContent = '';
    display(visible);
  }
  function stop() { active = null; pointer = null; }
  function addPoint(e) {
    if (!active || !editable || pointer !== e.pointerId) return;
    if (points >= 24000) {
      $('ink-limit').textContent = 'Drawing full. Undo strokes or clear the drawing to continue.';
      stop();
      return;
    }
    const box = canvas.getBoundingClientRect();
    const x = Math.round(Math.max(0,Math.min(1,(e.clientX-box.left)/box.width))*canvas.width);
    const y = Math.round(Math.max(0,Math.min(1,(e.clientY-box.top)/box.height))*canvas.height);
    const path = active.path;
    if (path.length && Math.hypot(x-path.at(-2),y-path.at(-1))<2) return;
    path.push(x,y);
    points++;
    draw(active,Math.max(2,path.length-2));
    changed();
  }
  listen(canvas,'pointerdown',e=>{
    if (!editable || !e.isPrimary || e.button!==0) return;
    if (strokes.length >= 800 || points >= 24000) {
      $('ink-limit').textContent = 'Drawing full. Undo strokes or clear the drawing to continue.';
      return;
    }
    canvas.setPointerCapture(e.pointerId);
    pointer = e.pointerId;
    active = {color:erase ? null : $('ink').value, width:erase ? 40 : Number($('weight').value), path:[]};
    strokes.push(active);
    addPoint(e);
    display(true);
  });
  listen(canvas,'pointermove',addPoint);
  function finish(e) {
    if (e.pointerId !== pointer) return;
    if (e.type==='pointerup') addPoint(e);
    stop();
    // Finish with the same continuous paths used by every receiving browser.
    repaint();
  }
  listen(canvas,'pointerup',finish);
  listen(canvas,'lostpointercapture',finish);
  listen($('draw-toggle'),'click',()=>display(!visible));
  listen($('pen'),'click',()=>tool(false));
  listen($('ink'),'input',()=>tool(false));
  listen($('eraser'),'click',()=>tool(true));
  listen($('undo-stroke'),'click',()=>{if(editable && strokes.length){stop();strokes.pop();repaint();changed();}});
  listen($('clear-ink'),'click',()=>{
    if(editable && strokes.length && confirm('Clear the drawing for everyone? Your typed notes will stay.')) {
      stop(); strokes=[]; repaint(); changed();
    }
  });
  tool(false);
  repaint();
  return {
    setEditable(value) { editable=value; if (!value) stop(); display(visible); },
    pack(text) { return strokes.length ? prefix + JSON.stringify({text,strokes}) : text; },
    load(content) {
      const data = content.startsWith(prefix) ? JSON.parse(content.slice(prefix.length)) : {text:content,strokes:[]};
      stop();
      if (data.strokes.length && !strokes.length) visible=true;
      if (!data.strokes.length && !editable) visible=false;
      strokes=data.strokes;
      repaint();
      return data.text;
    },
    destroy() { listeners.abort(); stop(); editable=visible=false; strokes=[]; repaint(); }
  };
}
