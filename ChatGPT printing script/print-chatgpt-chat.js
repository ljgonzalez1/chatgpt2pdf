/*
 * ChatGPT2PDF v1.2 — local, browser-console PDF exporter.
 * Paste this entire file into DevTools Console on an open ChatGPT chat.
 * Edit the options at the END of this file before pasting, if desired.
 * Help: printChatGPTPDF.help();  Validate: printChatGPTPDF.validate({...});
 * Cancel: cancelChatGPTPDF();    Last result: printChatGPTPDF.lastResult
 *
 * DOM-only: no private API calls, external libraries, screen capture or uploads.
 * Exports the active conversation branch and publicly displayed reasoning summaries.
 * Virtualization and rich interactive content are handled on a best-effort basis.
 * Disable browser Headers and footers in the print dialog; save as PDF.
 */
(() => {
  'use strict';
  const PREFIX = '[ChatGPT PDF]';
  const CONFIG = Object.freeze({
    page: 'A4', margin: '5mm', landscape: false, theme: 'light',
    title: true, showMessageRoles: true, copySiteStyles: true,
    editedDOM: false, scan: true, scrollDelay: 250, retries: 3, maxScrollSteps: 18000,
    expand: true, expandDelay: 300, expandWait: 1500, expandRetries: 3,
    maxExpansionClicks: 18000, captureArtifacts: true, artifactWait: 850,
    maxArtifactPreviews: 400, allowPartial: false, printAutomatically: true,
    imageWait: 14000, debug: false,
    expectedTurnCount: null, includeReasoning: true, includeSources: true,
    preserveCrossOriginFrames: true, maxWidth: 'none',
    fontSize: 13, codeFontSize: 10.5, userLabel: 'You', assistantLabel: 'ChatGPT'
  });
  const integer = (a,b) => v => Number.isSafeInteger(v) && v >= a && v <= b;
  const bool = v => typeof v === 'boolean';
  const oneOf = (...values) => v => values.includes(v);
  const length = '(?:0|(?:\\d+(?:\\.\\d+)?|\\.\\d+)(?:mm|cm|pt|in|px))';
  const marginRE = new RegExp(`^${length}(?:\\s+${length}){0,3}$`, 'i');
  const spec = (accepted,test,description) => ({accepted,test,description});
  const flag = description => spec('true | false',bool,description);
  const int = (a,b,description) => spec(`integer ${a}..${b}`,integer(a,b),description);
  const SPEC = Object.freeze({
    page: spec('A3 | A4 | A5 | Letter | Legal',oneOf('A3','A4','A5','Letter','Legal'),'Paper size.'),
    margin: spec('1–4 CSS lengths, or 0',v=>typeof v==='string'&&marginRE.test(v),'Page margins.'),
    landscape: flag('Landscape orientation.'),
    theme: spec('light | dark | current',oneOf('light','dark','current'),'Print color scheme.'),
    title: flag('Add conversation title.'), showMessageRoles: flag('Add author labels.'),
    copySiteStyles: flag('Reuse available site stylesheets and theme variables.'),
    editedDOM: flag('Export only currently mounted, visible messages in DOM order; do not scroll or expand.'),
    scan: flag('Scan the full scrollable transcript.'), scrollDelay: int(0,10000,'Delay between scrolls (ms).'),
    retries: int(0,6,'Additional history passes.'), maxScrollSteps: int(1,100000,'Maximum scroll steps per pass.'),
    expand: flag('Open recognized inline disclosures.'), expandDelay: int(0,10000,'Minimum delay after click (ms).'),
    expandWait: int(0,60000,'DOM quiet period for expansion (ms).'), expandRetries: int(0,10,'Additional attempts for a control.'),
    maxExpansionClicks: int(0,100000,'Maximum total expansion clicks.'),
    captureArtifacts: flag('Freeze readable canvas and embedded frame content.'), artifactWait: int(0,60000,'Embedded frame wait (ms).'),
    maxArtifactPreviews: int(0,5000,'Maximum embedded frames retained.'),
    allowPartial: flag('Allow automatic printing if transcript checks fail.'), printAutomatically: flag('Automatically open print dialog.'),
    imageWait: int(0,120000,'Image loading timeout (ms).'), debug: flag('Verbose console diagnostics.'),
    expectedTurnCount: spec('null | positive integer',v=>v===null||integer(1,1000000)(v),'Optional independently known number of visible user/assistant turns.'),
    includeReasoning: flag('Include visible thinking summaries and their inline disclosures.'),
    includeSources: flag('Preserve visible citations and sources, without opening side panels.'),
    preserveCrossOriginFrames: flag('Keep inaccessible frame URLs in sandboxed native iframes; otherwise show a placeholder.'),
    maxWidth: spec('none | positive CSS length',v=>v==='none'||(typeof v==='string'&&new RegExp(`^${length}$`,'i').test(v)&&parseFloat(v)>0),'Optional maximum print content width.'),
    fontSize: spec('number 8..24',v=>typeof v==='number'&&v>=8&&v<=24,'Body size in CSS px.'),
    codeFontSize: spec('number 6..24',v=>typeof v==='number'&&v>=6&&v<=24,'Code size in CSS px.'),
    userLabel: spec('nonempty string',v=>typeof v==='string'&&v.trim().length>0,'User label.'),
    assistantLabel: spec('nonempty string',v=>typeof v==='string'&&v.trim().length>0,'Assistant label.'),
    light: flag('Legacy alias for theme: true=light, false=dark.')
  });
  const delay = ms => new Promise(r=>setTimeout(r,ms));
  const timeout = (p,ms) => Promise.race([p,delay(ms)]);
  const tick = () => timeout(new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))),100);
  const log = (...a) => console.log(PREFIX,...a);
  const text = s => String(s??'').replace(/\s+/g,' ').trim();
  const TURN = '[data-testid^="conversation-turn-"],[data-turn-id],[data-turn="user"],[data-turn="assistant"]';
  const MODERN_MESSAGE = '[data-response-body],[data-local-conversation-final-assistant="true"],[data-markdown-text-style="assistant-message"],[data-markdown-text-style="user-message"],[data-content-search-unit-key$=":assistant"],[data-content-search-unit-key$=":user"],[data-chatgpt-search-unit-key$=":assistant"],[data-chatgpt-search-unit-key$=":user"]';
  const MESSAGE = '[data-message-author-role="user"],[data-message-author-role="assistant"],[data-conversation-role="user"],[data-conversation-role="assistant"],[data-pdf-role="user"],[data-pdf-role="assistant"],[data-testid="user-message"],[data-testid="assistant-message"],' + MODERN_MESSAGE;
  const OUTSIDE = 'nav,aside,header,footer,[role="navigation"],[role="dialog"],form,[contenteditable="true"],#prompt-textarea';
  const REASON = '[data-testid*="thinking" i],[data-testid*="reasoning" i],[data-testid*="thought" i],[data-testid*="research-step" i]';
  const ACTIONS = '[data-testid="message-actions"],[data-testid="user-message-actions"],[data-testid="assistant-message-actions"],[data-testid="turn-action-bar"],[data-testid="copy-turn-action-button"],[data-testid="regenerate-turn-action-button"],[data-testid="good-response-turn-action-button"],[data-testid="bad-response-turn-action-button"],[role="tooltip"],[data-testid="message-feedback"],.sr-only';
  const SOURCE = '[data-testid*="citation" i],[data-testid*="source" i],[data-testid*="reference" i]';
  let active = null;

  function currentTheme() {
    const root = document.documentElement;
    for(const v of [root.dataset.theme, root.dataset.mode]) if(v==='dark'||v==='light') return v;
    if(root.classList.contains('dark')) return 'dark';
    if(root.classList.contains('light')) return 'light';
    const scheme = getComputedStyle(root).colorScheme;
    if(scheme==='dark'||scheme==='light') return scheme;
    return matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light';
  }
  function validate(options={}) {
    if(!options || Object.prototype.toString.call(options)!=='[object Object]') throw new TypeError(`${PREFIX} Options must be an object.`);
    const errors=[];
    for(const [key,value] of Object.entries(options)) {
      if(!Object.hasOwn(SPEC,key)) errors.push(`Unknown option: ${key}`);
      else if(!SPEC[key].test(value)) errors.push(`${key}: expected ${SPEC[key].accepted}`);
    }
    if(Object.hasOwn(options,'light')&&Object.hasOwn(options,'theme')&&options.theme!==(options.light?'light':'dark')) errors.push('light and theme conflict.');
    if(errors.length) throw new TypeError(`${PREFIX} Invalid options:\n${errors.join('\n')}\nUse printChatGPTPDF.help().`);
    const c={...CONFIG,...options};
    if(Object.hasOwn(options,'light')&&!Object.hasOwn(options,'theme')) c.theme=options.light?'light':'dark';
    if(c.theme==='current') c.theme=currentTheme();
    if(c.editedDOM){c.scan=false;c.expand=false;}
    c.light=c.theme==='light'; return c;
  }
  function help() {
    const rows=Object.entries(SPEC).map(([name,v])=>({parameter:name,defaultValue:CONFIG[name]??(name==='expectedTurnCount'?'null':'— (alias)'),acceptedValues:v.accepted,description:v.description}));
    console.table(rows); log('Usage: printChatGPTPDF({page:"A4", margin:"5mm", theme:"light"});'); return rows;
  }
  function visible(el) {
    if(!el?.isConnected) return false;
    const s=el.ownerDocument.defaultView?.getComputedStyle(el);
    return !!s&&s.display!=='none'&&s.visibility!=='hidden'&&(el.getClientRects().length>0||s.display==='contents');
  }
  function ownRole(el) {
    for(const attr of ['data-pdf-role','data-turn','data-message-author-role','data-conversation-role']){
      const value=el.getAttribute(attr);if(value==='user'||value==='assistant')return value;
    }
    const test=el.getAttribute('data-testid');
    if(test==='user-message'||test==='assistant-message')return test==='user-message'?'user':'assistant';
    for(const attr of ['data-content-search-unit-key','data-chatgpt-search-unit-key']){
      const match=/(?:^|:)(user|assistant)$/.exec(el.getAttribute(attr)||'');
      if(match)return match[1];
    }
    const style=el.getAttribute('data-markdown-text-style');
    if(style==='assistant-message'||style==='user-message')return style.replace('-message','');
    if(el.hasAttribute('data-response-body')||el.getAttribute('data-local-conversation-final-assistant')==='true')return 'assistant';
    return null;
  }
  function roleOf(el) {
    const r=ownRole(el);if(r)return r;
    const roles=new Set([...el.querySelectorAll(MESSAGE)].map(ownRole).filter(Boolean));
    return roles.size===1?[...roles][0]:null;
  }
  function indexOf(el) {
    const n=/^conversation-turn-(\d+)$/.exec(el.getAttribute('data-testid')||'');
    if(n) return Number(n[1]);
    const p=el.getAttribute('aria-posinset');
    return p&&/^\d+$/.test(p)?Number(p):null;
  }
  function rows(edited=false) {
    function find(r){
      const candidates=[...r.querySelectorAll(`${TURN},${MESSAGE}`)].filter(e=>{
        if(e.closest(OUTSIDE)||e.closest(ACTIONS))return false;
        // Accessible author headings are labels, never message bodies.
        if(e.matches('h1,h2,h3,h4,h5,h6')&&!e.hasAttribute('data-pdf-role'))return false;
        // A final-response wrapper may also include feedback and toolbars. Prefer
        // actual response bodies, unless the wrapper has an explicit manual role.
        if(!e.hasAttribute('data-pdf-role')&&e.matches('[data-local-conversation-final-assistant="true"]')&&e.querySelector('[data-response-body]'))return false;
        if(!e.hasAttribute('data-pdf-role')&&e.matches('[data-content-search-unit-key],[data-chatgpt-search-unit-key]')&&e.querySelector('[data-response-body]'))return false;
        // A container wrapping different authors is not itself a turn.
        const roles=new Set([ownRole(e),...Array.from(e.querySelectorAll(MESSAGE),ownRole)].filter(Boolean));
        if(roles.size>1)return false;
        if(edited)return !!roleOf(e)&&isHydrated(e)&&visible(e)&&!e.closest('[hidden],[aria-hidden="true"],[inert]');
        return !!roleOf(e)||indexOf(e)!==null;
      });
      const selected=new Set(candidates);
      return candidates.filter(e=>{for(let p=e.parentElement;p;p=p.parentElement)if(selected.has(p))return false;return true;});
    }
    // Do not assume the first <main> is still the transcript after DOM editing.
    const primary=document.querySelector('main');
    const found=primary?find(primary):[];
    return found.length?found:find(document);
  }
  function identity(el) {
    const idx=indexOf(el), id=el.getAttribute('data-turn-id')||el.getAttribute('data-message-id')||el.getAttribute('data-response-body')||el.getAttribute('data-chatgpt-selection-message-id')||el.getAttribute('data-content-search-unit-key')||el.getAttribute('data-chatgpt-search-unit-key')||el.querySelector(MESSAGE)?.getAttribute('data-message-id')||el.querySelector('[data-response-body]')?.getAttribute('data-response-body');
    return idx!==null?`i:${idx}`:id?`id:${id}`:null;
  }
  function isHydrated(el) {
    if(!roleOf(el)) return false;
    const messages=el.matches(MESSAGE)?[el]:[...el.querySelectorAll(MESSAGE)];
    if(messages.some(m=>text(m.textContent)||m.querySelector('img,svg,canvas,iframe,video,math,pre,table,[data-testid*="file" i]'))) return true;
    if(ownRole(el)&&(text(el.textContent)||el.querySelector('img,svg,canvas,iframe,video,math,pre,table')))return true;
    // Some image-generation and tool-result turns have no message-author node.
    if(el.querySelector('img,canvas,iframe,video,pre,table,.markdown,[data-testid="generated-image-gallery"],[data-testid*="file-card" i]')) return true;
    return [...el.querySelectorAll('p,li,[data-conversation-role] ~ div')].some(n=>!n.closest(ACTIONS)&&text(n.textContent).length>0);
  }
  function getScroller(row) {
    for(let e=row?.parentElement;e;e=e.parentElement) {
      const s=getComputedStyle(e);
      if(/auto|scroll|overlay/.test(s.overflowY)&&e.scrollHeight>e.clientHeight+4) return e;
    }
    return document.scrollingElement||document.documentElement;
  }
  function scrollToY(el,y) { el.scrollTop=y; }
  function maxScroll(el) {return Math.max(0,el.scrollHeight-el.clientHeight);}
  function titleOf() {
    const id=location.pathname.split('/c/')[1]?.split('/')[0];
    if(id) {
      const links=[...document.querySelectorAll('nav a[href],aside a[href]')];
      const selected=links.find(a=>{try{return new URL(a.href).pathname.endsWith('/c/'+id);}catch{return false;}});
      const t=text(selected?.querySelector('[title]')?.getAttribute('title')||selected?.textContent);
      if(t) return t;
    }
    return text(document.title.replace(/\s*[-–|]\s*ChatGPT\s*$/i,''))||'ChatGPT conversation';
  }
  function isGenerating() {
    return !![...document.querySelectorAll('[data-testid="stop-button"],button[aria-label="Stop generating"],button[aria-label="Detener generación"]')].find(visible);
  }
  const DISCLOSURE_LABEL = /^(?:(?:show|see|view|read) (?:more|all|details|steps|thinking|reasoning)|expand(?: all| details)?|(?:mostrar|ver|leer) (?:más|todo|detalles|pasos|razonamiento)|desplegar|expandir|thought for|thinking for|pensó durante|razonó durante|thinking completed|razonamiento completado)(?:\b|\s|$)/iu;
  const EXCLUDE_CLICK = /(?:copy|copiar|regenerate|regenerar|retry|reintentar|edit|editar|share|compartir|download|descargar|delete|eliminar|feedback|vote|votar|read aloud|leer en voz alta|open in|abrir en|send|enviar|next|previous|anterior|siguiente|menu|menú|source|fuente|citation|cita|canvas|lienzo|play|reproducir|install|instalar|connect|conectar)/iu;
  function candidateButtons(row,cfg) {
    return [...row.querySelectorAll('details,button,[role="button"],[aria-expanded]')].filter(el=>{
      if(!visible(el)||el.closest(ACTIONS)||el.closest('a[href], [role="link"], [inert]')) return false;
      if(!cfg.includeReasoning&&el.closest(REASON)) return false;
      if(el.localName==='details') return !el.open;
      if(el.getAttribute('aria-expanded')==='true'||el.getAttribute('data-state')==='open') return false;
      if(el.hasAttribute('aria-haspopup')&&el.getAttribute('aria-haspopup')!=='false') return false;
      if(el.hasAttribute('popovertarget')||el.matches(':disabled,[aria-disabled="true"]')) return false;
      const label=text(el.getAttribute('aria-label')||el.getAttribute('title')||el.textContent);
      const meta=text(el.getAttribute('data-testid'));
      if(EXCLUDE_CLICK.test(label)||EXCLUDE_CLICK.test(meta)||el.closest(SOURCE)) return false;
      const controlled=el.getAttribute('aria-controls');
      const inline=controlled?row.contains(row.ownerDocument.getElementById(controlled)):false;
      if(DISCLOSURE_LABEL.test(label)||/^(?:show-more|expand-message|thinking-toggle|reasoning-toggle)(?:-|$)/i.test(meta)) return true;
      return (el.getAttribute('aria-expanded')==='false'||el.getAttribute('data-state')==='closed')&&(inline||!!el.closest(REASON));
    });
  }
  function toggleKey(row,el) {
    const path=[];
    for(let e=el;e&&e!==row&&e.parentElement;e=e.parentElement) path.unshift(`${e.localName}:${[...e.parentElement.children].indexOf(e)}`);
    return `${el.getAttribute('data-testid')||''}:${el.getAttribute('aria-controls')||''}:${path.join('/')}`;
  }
  function signature(el) {return `${el.textContent}:${el.querySelectorAll('*').length}:${[...el.querySelectorAll('img')].map(i=>i.currentSrc||i.src).join('|')}`;}
  async function settle(resolve,cfg,check,afterClick=false) {
    const start=Date.now(); let changed=start,last=null,observer=new MutationObserver(()=>{changed=Date.now();});
    const quiet=cfg.expandWait, min=afterClick?cfg.expandDelay:0, ceiling=Math.max(8000,quiet*4,min*2);
    try {
      while(true) {
        check(); const el=resolve(); if(!el) return false;
        if(last!==el){observer.disconnect();last=el;changed=Date.now();observer.observe(el,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['aria-expanded','aria-busy','data-state','open','hidden','src']});}
        const now=Date.now();
        if(now-start>=min&&now-changed>=quiet&&!el.matches('[aria-busy="true"]')&&!el.querySelector('[aria-busy="true"]')) return true;
        if(now-start>=ceiling) return false;
        await delay(Math.max(20,Math.min(100,quiet||min||20)));
      }
    } finally {observer.disconnect();}
  }

  // No HTML string injection: compatible with pages enforcing Trusted Types.
  function make(doc,tag,cls,content) {const e=doc.createElement(tag);if(cls)e.className=cls;if(content!=null)e.textContent=content;return e;}
  function safeURL(value,base,resource=false) {
    if(typeof value!=='string'||!value.trim())return null;
    try {const u=new URL(value,base);return ['https:','http:'].includes(u.protocol)||(resource&&['blob:','data:'].includes(u.protocol))?u.href:null;} catch{return null;}
  }
  function placeholder(doc,msg) {return make(doc,'span','gp-placeholder',`[${msg}]`);}
  function copyVariables(source,target) {
    const cs=source.ownerDocument.defaultView.getComputedStyle(source);
    for(const p of cs) if(p.startsWith('--')) target.style.setProperty(p,cs.getPropertyValue(p));
  }
  const VISUAL_PROPS=['display','width','height','min-width','min-height','max-width','max-height','aspect-ratio','box-sizing','padding','margin','border','border-radius','background-color','background-image','color','font-family','font-size','font-weight','line-height','text-align','white-space','overflow-wrap','opacity','fill','stroke','stroke-width','flex','flex-direction','flex-wrap','align-items','justify-content','gap','grid-template-columns','grid-template-rows','grid-column','grid-row','position','top','left','right','bottom','transform','transform-origin','object-fit','box-shadow'];
  function freezeStyles(src,dst) {
    try {const cs=src.ownerDocument.defaultView.getComputedStyle(src);for(const p of VISUAL_PROPS){const v=cs.getPropertyValue(p);if(v)dst.style.setProperty(p,v);} if(['fixed','sticky'].includes(cs.position))dst.style.position='static';}catch{}
  }
  function controlSnapshot(src,doc) {
    if(src.localName==='select') return make(doc,'span','gp-control', [...src.selectedOptions].map(o=>o.textContent).join(', '));
    if(src.type==='checkbox'||src.type==='radio') return make(doc,'span','gp-control',src.checked?'☑':'☐');
    if(src.type==='password'||src.type==='hidden') return null;
    if(src.type==='range') {
      const label=make(doc,'span','gp-control',`${src.value} (${src.min||'0'}–${src.max||'100'})`);
      return label;
    }
    return make(doc,'span','gp-control',src.value||src.placeholder||'');
  }
  function cloneContext(cfg,doc) {
    return {cfg,doc,frames:0,frozenFrames:0,crossOriginFrames:0,omittedFrames:0,failedCanvases:0,openShadows:0};
  }
  function cloneRendered(src,ctx,freeze=false,depth=0) {
    const {doc,cfg}=ctx;
    if(depth>300)return placeholder(doc,'Nested content limit reached');
    if(src.nodeType===Node.TEXT_NODE) return doc.createTextNode(src.nodeValue||'');
    if(src.nodeType!==Node.ELEMENT_NODE) return null;
    const tag=src.localName.toLowerCase();
    if(src.matches(ACTIONS)||(!cfg.includeReasoning&&src.matches(REASON))||(!cfg.includeSources&&src.matches(SOURCE))) return null;
    if(src.hasAttribute('hidden')||src.getAttribute('aria-hidden')==='true'&&tag!=='svg'&&!src.closest('svg,math,.katex,.katex-display')&&!src.matches('img,canvas'))return null;
    if(['script','noscript','style','link','meta','base','audio','object','embed','template','dialog'].includes(tag))return null;
    if(['input','textarea','select'].includes(tag))return controlSnapshot(src,doc);
    if(tag==='canvas') {
      if(!cfg.captureArtifacts)return placeholder(doc,'Canvas graphic');
      try {const i=make(doc,'img','gp-snapshot'); i.src=src.toDataURL('image/png');i.alt=src.getAttribute('aria-label')||'Canvas graphic';const r=src.getBoundingClientRect();if(r.width)i.style.width=`${r.width}px`;return i;}
      catch{ctx.failedCanvases++;return placeholder(doc,'Canvas could not be captured');}
    }
    if(tag==='video') {
      const img=make(doc,'img','gp-snapshot');img.alt='Video preview';
      if(cfg.captureArtifacts&&src.videoWidth&&src.readyState>=2)try{const c=src.ownerDocument.createElement('canvas');c.width=src.videoWidth;c.height=src.videoHeight;c.getContext('2d').drawImage(src,0,0);img.src=c.toDataURL('image/png');return img;}catch{}
      const p=safeURL(src.poster,src.baseURI,true);if(p){img.src=p;return img;}return placeholder(doc,'Video preview unavailable');
    }
    if(tag==='iframe') {
      if(!visible(src))return null;
      if(!cfg.captureArtifacts||ctx.frames>=cfg.maxArtifactPreviews){ctx.omittedFrames++;return placeholder(doc,'Embedded preview omitted');}
      ctx.frames++;
      try {
        const fd=src.contentDocument;
        if(fd?.body&&fd.readyState!=='loading'&&fd.body.childNodes.length) {
          // Flatten rendered frame DOM to avoid executing its scripts again.
          const box=make(doc,'div','gp-artifact');
          freezeStyles(fd.body,box);box.style.width='100%';box.style.height='auto';box.style.maxWidth='100%';box.style.position='static';
          for(const child of fd.body.childNodes){const n=cloneRendered(child,ctx,true,depth+1);if(n)box.append(n);}
          ctx.frozenFrames++;return box;
        }
      }catch{}
      ctx.crossOriginFrames++;
      const url=src.getAttribute('src')&&safeURL(src.getAttribute('src'),src.baseURI,true);
      if(!cfg.preserveCrossOriginFrames||!url){ctx.omittedFrames++;return placeholder(doc,'Embedded frame unavailable');}
      const f=make(doc,'iframe','gp-native-frame');f.setAttribute('sandbox','');f.referrerPolicy='no-referrer';f.loading='eager';f.src=url;f.title=src.title||'Embedded preview';
      const r=src.getBoundingClientRect();f.style.width=`${Math.max(100,r.width)}px`;f.style.height=`${Math.max(100,r.height)}px`;return f;
    }
    // Keep rich buttons (image/file/citation cards), but remove their behavior.
    const isButton=tag==='button'||src.getAttribute('role')==='button';
    const buttonMeta=text(`${src.getAttribute('data-testid')||''} ${src.getAttribute('aria-label')||''} ${src.getAttribute('title')||''}`);
    if(isButton&&!src.querySelector('img,canvas,iframe,table,pre,p')&&!text(src.textContent)&&!src.matches(SOURCE))return null;
    if(isButton&&/copy|regenerate|retry|edit|share|feedback|read-aloud|next-response|previous-response|download-action/i.test(buttonMeta)&&!src.querySelector('img,canvas,iframe'))return null;
    const replaceTag=tag==='form'?'div':isButton&&tag==='button'?'span':null;
    let dst;
    try {dst=replaceTag?doc.createElement(replaceTag):doc.createElementNS(src.namespaceURI,src.localName);}catch{dst=make(doc,'div');}
    for(const attr of src.attributes) {
      const name=attr.name.toLowerCase(),value=attr.value;
      if(name==='data-theme'&&(value==='dark'||value==='light')){dst.setAttribute(name,cfg.theme);continue;}
      if(name.startsWith('on')||['autofocus','contenteditable','tabindex','srcdoc','nonce','action','formaction','ping','srcset','sizes','popover','popovertarget','autoplay','inert','is'].includes(name))continue;
      if(isButton&&['role','aria-expanded','aria-controls','aria-haspopup','type','disabled'].includes(name))continue;
      if(name==='href'||name==='xlink:href'||name==='src'||name==='poster') {
        if((tag==='use'||tag==='a')&&value.startsWith('#')){dst.setAttributeNS(attr.namespaceURI,attr.name,value);continue;}
        const url=safeURL(value,src.baseURI,tag!=='a');if(!url)continue;
        dst.setAttributeNS(attr.namespaceURI,attr.name,url);continue;
      }
      try{dst.setAttributeNS(attr.namespaceURI,attr.name,value);}catch{}
    }
    if(isButton)dst.classList.add('gp-static-control');
    if(freeze||(!cfg.copySiteStyles&&src.closest('svg,[role="img"],[data-testid*="chart" i]')))freezeStyles(src,dst);
    if(tag==='img') {
      const url=safeURL(src.currentSrc||src.getAttribute('src'),src.baseURI,true);
      if(url)dst.setAttribute('src',url);else dst.removeAttribute('src');
      dst.setAttribute('loading','eager');dst.setAttribute('decoding','sync');
    }
    if(tag==='a'){dst.setAttribute('rel','noopener noreferrer');dst.setAttribute('target','_blank');}
    if(tag==='details'&&cfg.expand)dst.setAttribute('open','');
    // Open shadow roots can be flattened; closed roots are not accessible.
    if(src.shadowRoot?.mode==='open') {
      ctx.openShadows++;
      for(const child of src.shadowRoot.childNodes){const n=cloneRendered(child,ctx,true,depth+1);if(n)dst.append(n);}
    } else if(tag==='slot'&&src.assignedNodes) {
      const nodes=src.assignedNodes({flatten:true});
      for(const child of nodes.length?nodes:src.childNodes){const n=cloneRendered(child,ctx,freeze,depth+1);if(n)dst.append(n);}
    } else {
      for(const child of src.childNodes){const n=cloneRendered(child,ctx,freeze,depth+1);if(n)dst.append(n);}
    }
    return dst;
  }
  function css(c) {
    const ink=c.light?'#202124':'#ececec', muted=c.light?'#505660':'#bdbdbd', bg=c.light?'#fff':'#212121', card=c.light?'#f3f3f3':'#303030', code=c.light?'#f5f6f8':'#171717', border=c.light?'#d8dadd':'#565656';
    return `
@page {size:${c.page} ${c.landscape?'landscape':'portrait'};margin:${c.margin};}
@page {@top-left{content:none}@top-center{content:none}@top-right{content:none}@bottom-left{content:none}@bottom-center{content:none}@bottom-right{content:none}}
:root {color-scheme:${c.theme}!important;--gp-ink:${ink};--gp-bg:${bg};--gp-card:${card};--gp-code:${code};--gp-border:${border};--gp-muted:${muted};}
html,body {height:auto!important;min-height:0!important;max-height:none!important;width:auto!important;max-width:none!important;overflow:visible!important;margin:0!important;padding:0!important;background:${bg}!important;color:${ink}!important;}
body {font-family:Arial,Helvetica,sans-serif;font-size:${c.fontSize}px;line-height:1.48;}
html,body,.gp-chat {-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important;}
.gp-chat {display:block!important;width:100%!important;max-width:${c.maxWidth}!important;margin:0 auto!important;padding:0!important;overflow:visible!important;}
.gp-title {font:700 22px/1.25 Arial,sans-serif;margin:0 0 1.1em;break-after:avoid;}
.gp-entry {display:flow-root!important;position:relative!important;overflow:visible!important;min-height:0!important;height:auto!important;max-height:none!important;width:100%!important;max-width:none!important;margin:0 0 20px!important;padding:0 0 4px!important;break-inside:auto!important;content-visibility:visible!important;contain:none!important;}
.gp-author {font:600 11px/1.4 Arial,sans-serif;color:${muted};margin:0 0 7px;break-after:avoid;}
.gp-entry[data-role="user"]>.gp-author {text-align:right;}
.gp-body,.gp-turn {display:flow-root!important;position:static!important;width:100%!important;max-width:100%!important;min-width:0!important;height:auto!important;max-height:none!important;overflow:visible!important;content-visibility:visible!important;contain:none!important;}
.gp-body :is([data-message-author-role],.markdown,.prose,.text-base,.group\\/turn,.group\\/conversation-turn) {max-width:100%!important;min-width:0!important;}
.gp-body :is([class*="thread-content-max-width"],[class*="thread-content-margin"],[class*="--thread-content-max-width"]) {max-width:100%!important;width:100%!important;padding-inline:0!important;}
.gp-body :is([data-message-author-role],.markdown,.prose,[data-turn-id]) {height:auto!important;max-height:none!important;overflow:visible!important;contain:none!important;content-visibility:visible!important;}
.gp-body :is(.markdown,.prose) {color:${ink}!important;}
.gp-body :is(.text-token-text-primary,.text-token-text-secondary,.text-token-text-tertiary) {color:${ink}!important;}
.gp-entry[data-role="user"] :is(.user-message-bubble,[class*="user-message-bubble"],[class*="bg-token-message-surface"]) {background:${card}!important;color:${ink}!important;border-radius:14px!important;max-width:96%!important;height:auto!important;max-height:none!important;overflow:visible!important;}
.gp-entry[data-role="user"] [data-message-author-role="user"] {width:100%!important;}
.gp-body :is(p,li,blockquote,td,th) {overflow-wrap:break-word;word-break:normal;orphans:2;widows:2;}
.gp-body :is(h1,h2,h3,h4,h5,h6) {break-after:avoid;color:${ink};}
.gp-body h1 {font-size:1.6em;}.gp-body h2 {font-size:1.35em;}.gp-body h3 {font-size:1.15em;}
.gp-body :is(p,ul,ol,blockquote,pre,table) {margin-block:0.65em;}
.gp-body ul {list-style:disc;padding-left:1.6em;}.gp-body ol {list-style:decimal;padding-left:1.6em;}
.gp-body blockquote {border-inline-start:3px solid ${border};padding-inline-start:12px;}
.gp-body :is(pre,code,kbd,samp) {font-family:"DejaVu Sans Mono",Consolas,"Liberation Mono",monospace!important;font-size:${c.codeFontSize}px!important;}
.gp-body pre,.gp-body pre * {white-space:pre-wrap!important;overflow-wrap:anywhere!important;word-break:break-word!important;line-height:1.4!important;tab-size:4!important;}
.gp-body pre {display:block!important;overflow:visible!important;max-height:none!important;height:auto!important;padding:9px!important;border-radius:6px;background:${code}!important;color:${ink};border:1px solid ${border};break-inside:auto!important;}
.gp-body :is(.markdown,.prose) :is([class*="overflow-x-auto"],[class*="overflow-y-auto"],[class*="max-h-"]) {overflow:visible!important;max-height:none!important;}
.gp-body :is([class*="line-clamp"],[class*="truncate"]) {text-overflow:clip!important;-webkit-line-clamp:unset!important;white-space:normal!important;}
.gp-body :is([class*="sticky"],[class*="fixed"]) {position:static!important;}
.gp-body :is([class*="TableViewport-"],[class*="TableFrame-"]) {width:100%!important;max-width:100%!important;min-width:0!important;overflow:visible!important;height:auto!important;max-height:none!important;}
.gp-body table {width:100%!important;max-width:100%!important;border-collapse:collapse!important;table-layout:auto;display:table!important;}
.gp-body thead {display:table-header-group!important;}.gp-body tbody{display:table-row-group!important;}.gp-body tr{display:table-row!important;break-inside:avoid;}
.gp-body :is(td,th) {display:table-cell!important;vertical-align:top;border-bottom:1px solid ${border};padding:5px 6px!important;white-space:normal!important;overflow-wrap:anywhere!important;min-width:0!important;font-size:0.91em;}
.gp-body th {background:${card};font-weight:600;}
.gp-body a[href] {color:${c.light?'#145cab':'#91c5ff'};text-decoration:underline;}
.gp-body :is(img,svg,canvas,video,iframe) {max-width:100%!important;}
.gp-body img {object-fit:contain!important;max-height:240mm!important;height:auto;}
.gp-body :is(img,figure,.gp-snapshot,.gp-artifact,iframe) {break-inside:avoid;}
.gp-body svg {overflow:visible;}
.gp-body .katex-display {overflow:visible!important;max-width:100%!important;white-space:normal!important;}
.gp-body .gp-artifact {display:block!important;overflow:visible!important;max-width:100%!important;min-width:0!important;}
.gp-body .gp-native-frame {border:1px solid ${border};border-radius:7px;}
.gp-static-control {cursor:default!important;pointer-events:none;}
.gp-control,.gp-placeholder {display:inline-block;color:${muted};font-size:0.9em;}
.gp-body .gp-reflow-grid {display:grid!important;grid-template-columns:repeat(auto-fit,minmax(min(100%,210px),1fr))!important;gap:8px!important;}
.gp-body .gp-reflow-flex {display:flex!important;flex-wrap:wrap!important;gap:8px!important;}
.gp-body .gp-reflow-flex>* {flex:1 1 210px!important;min-width:min(100%,170px)!important;max-width:100%!important;}
.gp-body .gp-reflow-child {min-width:0!important;width:100%!important;max-width:100%!important;}
.gp-warning {font:13px/1.4 Arial,sans-serif;background:${c.light?'#fff8e8':'#493b21'};color:${ink};border:1px solid #c49a54;border-radius:8px;padding:12px;margin:10px 0;}
.gp-toolbar {font:13px Arial,sans-serif;display:flex;gap:10px;align-items:center;flex-wrap:wrap;padding:10px;border-bottom:1px solid ${border};margin:0 0 18px;}
.gp-toolbar button {background:${card};color:${ink};border:1px solid ${border};border-radius:5px;padding:7px 12px;cursor:pointer;}
@media screen {body {padding:16px!important;}.gp-chat {max-width:min(${c.maxWidth==='none'?'100%':c.maxWidth},var(--gp-page-width,756px))!important;}}
@media print {.gp-toolbar,.gp-warning,#gp-status {display:none!important;} .gp-chat,.gp-entry,.gp-body {overflow:visible!important;}}
`;
  }
  function screenWidth(c) {
    const mm={A3:[297,420],A4:[210,297],A5:[148,210],Letter:[215.9,279.4],Legal:[215.9,355.6]}[c.page];
    const lengths=c.margin.split(/\s+/).map(s=>parseFloat(s)*({mm:96/25.4,cm:96/2.54,pt:96/72,in:96,px:1}[s.match(/[a-z]+$/i)?.[0]?.toLowerCase()]||1));
    const left=lengths[3]??lengths[1]??lengths[0],right=lengths[1]??lengths[0];
    return Math.max(100,mm[c.landscape?1:0]*96/25.4-left-right);
  }
  function repairLayouts(doc,main) {
    let count=0;
    for(const el of main.querySelectorAll('div,section,article,p,a')) {
      if(el.closest('svg,math,.katex,pre,code,table,.gp-artifact')||el.querySelector('svg,math,table,pre')||text(el.textContent).length<45)continue;
      const r=el.getBoundingClientRect();if(r.width<8||r.width>=105||r.height<45)continue;
      for(let child=el,i=0;child.parentElement&&i<8;i++,child=child.parentElement){
        const p=child.parentElement;if(p===main||p.classList.contains('gp-entry'))break;
        if(p.getBoundingClientRect().width>=220&&child.getBoundingClientRect().width<135){
          const d=doc.defaultView.getComputedStyle(p).display;
          if(d.includes('grid'))p.classList.add('gp-reflow-grid');else if(d.includes('flex'))p.classList.add('gp-reflow-flex');else child.classList.add('gp-reflow-child');count++;break;
        }
      }
    }return count;
  }
  function orderEntries(entries,edges) {
    const values=[...entries.values()];
    if(values.every(v=>v.index!==null))return {ordered:values.sort((a,b)=>a.index-b.index),cycle:false};
    const keys=new Set(entries.keys()), incoming=new Map([...keys].map(k=>[k,0])), outgoing=new Map([...keys].map(k=>[k,new Set()]));
    for(const [a,bs] of edges)for(const b of bs)if(keys.has(a)&&keys.has(b)&&!outgoing.get(a).has(b)){outgoing.get(a).add(b);incoming.set(b,incoming.get(b)+1);}
    const available=[...keys].filter(k=>incoming.get(k)===0),ordered=[];
    while(available.length){const k=available.shift();ordered.push(entries.get(k));for(const b of outgoing.get(k)){incoming.set(b,incoming.get(b)-1);if(incoming.get(b)===0)available.push(b);}}
    const cycle=ordered.length!==keys.size;
    if(cycle)for(const v of values)if(!ordered.includes(v))ordered.push(v);
    return {ordered,cycle};
  }
  function waitImages(doc,ms) {
    return timeout(Promise.allSettled([...doc.images].map(img=>new Promise(resolve=>{
      if(img.complete)return resolve();img.addEventListener('load',resolve,{once:true});img.addEventListener('error',resolve,{once:true});
    }))),ms);
  }
  function styleReady(doc,ms=5000) {
    return timeout(Promise.allSettled([...doc.querySelectorAll('link[rel="stylesheet"]')].map(l=>new Promise(resolve=>{
      if(l.sheet)return resolve();l.addEventListener('load',resolve,{once:true});l.addEventListener('error',resolve,{once:true});
    }))),ms);
  }
  async function printChatGPTPDF(options={}) {
    const cfg=validate(options);
    if(active)throw Error('An export is already running. Call cancelChatGPTPDF() first.');
    const initialRows=rows(cfg.editedDOM);
    if(!initialRows.length)throw Error('No recognizable messages found. If you edited the HTML, keep an author marker or add data-pdf-role="user" / "assistant" to each message container.');
    if(isGenerating())throw Error('A response is still generating. Finish or stop it before exporting.');
    // Synchronously open before any await, to preserve the user gesture.
    const out=window.open('','_blank');if(!out)throw Error('Popup blocked. Allow popups for ChatGPT and rerun.');
    const doc=out.document;const control={cancel:false};active=control;
    const startURL=location.href;
    const chatTitle=titleOf();doc.title=`${chatTitle} - ChatGPT`;
    doc.documentElement.lang=document.documentElement.lang||'en';
    doc.documentElement.className=document.documentElement.className;
    doc.documentElement.classList.remove('light','dark');doc.documentElement.classList.add(cfg.theme);
    for(const k of ['data-theme','data-mode','dir'])if(document.documentElement.hasAttribute(k))doc.documentElement.setAttribute(k,k==='dir'?document.documentElement.getAttribute(k):cfg.theme);
    if(cfg.copySiteStyles){
      for(const source of document.head.querySelectorAll('link[rel="stylesheet"],style')){
        const node=doc.importNode(source,true);
        if(source.localName==='link'){node.href=source.href;}
        doc.head.append(node);
      }
      // Adopted stylesheets are not shareable across documents; copy their CSS if readable.
      for(const sheet of document.adoptedStyleSheets||[])try{const el=make(doc,'style');el.textContent=[...sheet.cssRules].map(r=>r.cssText).join('\n');doc.head.append(el);}catch{}
      if(currentTheme()===cfg.theme)copyVariables(document.documentElement,doc.documentElement);
    }
    const base=make(doc,'base');base.href=location.href;doc.head.prepend(base);
    const stylesheet=make(doc,'style');stylesheet.textContent=css(cfg);doc.head.append(stylesheet);
    doc.documentElement.style.setProperty('--gp-page-width',`${screenWidth(cfg)}px`);
    const statusNode=make(doc,'p',null,'Reading conversation…');statusNode.id='gp-status';
    const main=make(doc,'main','gp-chat');doc.body.replaceChildren(statusNode,main);
    const status=s=>{statusNode.textContent=s;if(cfg.debug)log(s);};
    const assertRunning=()=>{if(control.cancel||out.closed)throw Error('Export canceled.');if(location.href!==startURL)throw Error('Conversation changed during capture.');if(isGenerating())throw Error('Conversation began generating during capture.');};
    try{window.focus();}catch{}
    const entries=new Map(),known=new Map(),edges=new Map(),conflicts=new Set(),unidentified=new Set();
    const fallbackIds=new WeakMap();let fallbackSeq=0,clicks=0,passes=0,stablePasses=0,passSignature='',reachedTop=false,reachedBottom=false,captureError=null;
    const initialScroller=getScroller(initialRows[0]);const originalTop=initialScroller.scrollTop;
    const scrollers=new Map();
    function setScroller(s){if(!scrollers.has(s)){scrollers.set(s,[s.style.scrollBehavior,s.style.overflowAnchor]);s.style.scrollBehavior='auto';s.style.overflowAnchor='none';}return s;}
    if(!cfg.editedDOM)setScroller(initialScroller);
    function keyFor(row){const k=identity(row);if(k)return k;if(!fallbackIds.has(row))fallbackIds.set(row,`fallback:${++fallbackSeq}`);const f=fallbackIds.get(row);unidentified.add(f);return f;}
    function inventory(){
      const snapshot=rows(), keys=[];
      for(const row of snapshot){const key=keyFor(row),id=row.getAttribute('data-turn-id')||row.getAttribute('data-message-id')||null,role=roleOf(row);const old=known.get(key);
        if(old&&((old.id&&id&&old.id!==id)||(old.role&&role&&old.role!==role)))conflicts.add(key);
        known.set(key,{id:id||old?.id,role:role||old?.role,index:indexOf(row)});keys.push(key);
      }
      for(let i=1;i<keys.length;i++){if(keys[i-1]===keys[i]){conflicts.add(keys[i]);continue;}if(!edges.has(keys[i-1]))edges.set(keys[i-1],new Set());edges.get(keys[i-1]).add(keys[i]);}
      return snapshot.map((row,i)=>({row,key:keys[i]}));
    }
    function resolve(key){return rows().find(row=>identity(row)===key||fallbackIds.get(row)===key)||null;}
    async function expandRow(key){
      if(!cfg.expand)return {complete:true,remaining:0};
      const attempts=new Map();let afterClick=false,previous=null;
      while(true){
        assertRunning();let row=resolve(key);if(!row)return {complete:false,remaining:1,reason:'Turn was unmounted'};
        let targets=candidateButtons(row,cfg);
        if(!afterClick&&!targets.length)return {complete:true,remaining:0};
        const settled=await settle(()=>resolve(key),cfg,assertRunning,afterClick);row=resolve(key);
        if(!row||!settled)return {complete:false,remaining:Math.max(1,targets.length),reason:'Turn did not settle'};
        targets=candidateButtons(row,cfg);const progress=signature(row);
        if(previous&&previous.progress!==progress)attempts.delete(previous.key);
        if(!targets.length)return {complete:true,remaining:0};
        if(clicks>=cfg.maxExpansionClicks)return {complete:false,remaining:targets.length,reason:'Expansion limit reached'};
        const el=targets.find(n=>(attempts.get(toggleKey(row,n))||0)<=cfg.expandRetries);
        if(!el)return {complete:false,remaining:targets.length,reason:'Disclosures stayed closed'};
        const k=toggleKey(row,el);attempts.set(k,(attempts.get(k)||0)+1);previous={key:k,progress};
        clicks++;status(`Captured ${entries.size}/${known.size} observed turns; expansion ${clicks}`);
        try{if(el.localName==='details')el.open=true;else el.click();}catch(e){if(cfg.debug)console.warn(PREFIX,e);}
        afterClick=true;
      }
    }
    function capture(key,row,expansion){
      const role=roleOf(row);if(!role||!isHydrated(row))return;
      const previous=entries.get(key),otherFrames=[...entries].reduce((n,[k,v])=>n+(k===key?0:v.stats.frames),0);
      const ctx=cloneContext({...cfg,maxArtifactPreviews:Math.max(0,cfg.maxArtifactPreviews-otherFrames)},doc);
      const node=cloneRendered(row,ctx);if(!node)return;
      // A hydrated turn must never be replaced by an empty recycled shell.
      if(!text(node.textContent)&&!node.querySelector('img,svg,iframe,math,canvas,table,pre'))return;
      node.classList.add('gp-turn');node.style.removeProperty('transform');node.style.removeProperty('top');node.style.removeProperty('bottom');node.removeAttribute('data-scroll-anchor');node.removeAttribute('data-scroll-anchor-root');
      entries.set(key,{key,index:indexOf(row),role,node,stats:ctx,expansion,signature:signature(row),pass:passes});
      if(previous&&previous.role!==role)conflicts.add(key);
    }
    async function collect(){
      const current=inventory();
      // Capture hydrated nodes immediately; a virtualizer can recycle a row while another expands.
      const pending=[];
      for(const {key,row} of current){
        assertRunning();if(!isHydrated(row))continue;
        const prev=entries.get(key),sig=signature(row);
        const hasControls=cfg.expand&&candidateButtons(row,cfg).length>0;
        if(!prev||prev.signature!==sig)capture(key,row,{complete:!hasControls,remaining:hasControls?1:0,reason:'Expansion not attempted'});
        if(hasControls&&(!prev||prev.pass!==passes||prev.signature!==sig))pending.push(key);
      }
      for(const key of pending){const row=resolve(key);if(!row||!isHydrated(row))continue;const result=await expandRow(key);const latest=resolve(key);if(latest&&isHydrated(latest))capture(key,latest,result);}
      return current.length;
    }
    function reportHistory(){
      if(cfg.editedDOM){
        const missing=[...known.keys()].filter(k=>!entries.has(k));
        const expected=cfg.expectedTurnCount;
        const complete=missing.length===0&&entries.size===initialRows.length&&(expected===null||entries.size===expected);
        return {complete,missing,gaps:[],gapCount:0,expected,allIndexed:false,bounds:false,stable:false,verification:complete?'edited DOM snapshot only; full history not verified':'edited DOM snapshot incomplete'};
      }
      const missing=[...known.keys()].filter(k=>!entries.has(k));
      const indices=[...known.values()].map(x=>x.index).filter(Number.isSafeInteger).sort((a,b)=>a-b);
      const gaps=[];let gapCount=0;
      for(let j=1;j<indices.length;j++)if(indices[j]>indices[j-1]+1){gapCount+=indices[j]-indices[j-1]-1;for(let k=indices[j-1]+1;k<indices[j]&&gaps.length<100;k++)gaps.push(k);}
      const allIndexed=indices.length===known.size;
      const expected=cfg.expectedTurnCount;
      const countOK=expected===null?true:entries.size===expected;
      const stable=stablePasses>=1;
      const bounds=cfg.scan&&reachedTop&&reachedBottom;
      const inferred=allIndexed&&indices.length>0&&gapCount===0&&bounds&&stable;
      const complete=missing.length===0&&conflicts.size===0&&unidentified.size===0&&countOK&&(expected!==null||inferred)&&(!allIndexed||gapCount===0);
      return {complete,missing,gaps,gapCount,expected,allIndexed,bounds,stable,verification:complete?(expected!==null?'user-supplied count and observed DOM':'observed contiguous indexed turns and stable full scan'):'unverified'};
    }
    try{
      if(cfg.editedDOM){
        passes=1;
        // Freeze the original selection synchronously, in document order.
        // No scrolling, re-querying or clicking: React must not restore deleted turns.
        for(const [i,row] of initialRows.entries()){
          assertRunning();const key=`dom:${i+1}`;
          known.set(key,{role:roleOf(row),index:i+1});
          capture(key,row,{complete:true,remaining:0});
          if(entries.has(key))entries.get(key).index=i+1;
        }
      }else if(cfg.scan){
        for(let pass=0;pass<=cfg.retries;pass++){
          passes=pass+1;assertRunning();let s=setScroller(getScroller(rows()[0]));
          scrollToY(s,0);await tick();await delay(cfg.scrollDelay*2);await collect();
          let topStable=0;
          for(let i=0;i<4;i++){
            const before=known.size,oldHeight=s.scrollHeight;scrollToY(s,0);await delay(cfg.scrollDelay);await collect();
            if(s.scrollTop<=2&&before===known.size&&oldHeight===s.scrollHeight)topStable++;else topStable=0;
          }
          reachedTop=topStable>=2;reachedBottom=false;let bottomStable=0,stuck=0;
          for(let step=0;step<cfg.maxScrollSteps;step++){
            assertRunning();const beforeCount=known.size,beforeEntries=entries.size;
            await collect();s=setScroller(getScroller(rows()[0]));
            const top=s.scrollTop,limit=maxScroll(s);
            if(step%5===0)status(`Pass ${passes}/${cfg.retries+1}; ${entries.size}/${known.size} observed turns; ${clicks} expansions`);
            if(top>=limit-2){await delay(Math.max(100,cfg.scrollDelay*2));await collect();
              if(s.scrollTop>=maxScroll(s)-2&&beforeCount===known.size&&beforeEntries===entries.size)bottomStable++;else bottomStable=0;
              if(bottomStable>=3){reachedBottom=true;break;}continue;
            }
            bottomStable=0;scrollToY(s,Math.min(limit,top+Math.max(80,s.clientHeight*.45)));await tick();await delay(cfg.scrollDelay);
            if(Math.abs(s.scrollTop-top)<1&&beforeCount===known.size)stuck++;else stuck=0;if(stuck>=6)break;
          }
          // Explicitly hydrate any still-present empty shell, or revisit a pending disclosure.
          for(const k of [...known.keys()]){
            assertRunning();const old=entries.get(k);if(old?.expansion.complete)continue;
            let row=resolve(k);if(!row)continue;row.scrollIntoView({block:'center',behavior:'instant'});
            const started=Date.now();do{await delay(Math.max(50,cfg.scrollDelay));row=resolve(k);if(!row)break;if(isHydrated(row))break;}while(Date.now()-started<Math.max(2500,cfg.expandWait));
            if(row&&isHydrated(row)){const exp=await expandRow(k),latest=resolve(k);if(latest&&isHydrated(latest))capture(k,latest,exp);}
          }
          // Repeated inventory is evidence about the visible branch, not the server's full history.
          const sig=[...known.keys()].sort().join('|')+'#'+[...entries.keys()].sort().join('|');
          if(sig===passSignature)stablePasses++;else stablePasses=0;passSignature=sig;
          const h=reportHistory();if(h.complete&&[...entries.values()].every(e=>e.expansion.complete))break;
        }
      }else{passes=1;await collect();}
    }catch(e){if(control.cancel||out.closed){if(!out.closed)out.close();active=null;return {canceled:true};}captureError=e;console.error(PREFIX,e);}
    finally{
      for(const [s,[b,a]] of scrollers){s.style.scrollBehavior=b;s.style.overflowAnchor=a;}
      if(!cfg.editedDOM)try{initialScroller.scrollTop=originalTop;}catch{}
    }
    try{
      assertRunning();if(!entries.size)throw Error(`No rendered messages could be copied (${initialRows.length} candidates, ${known.size} observed). ${captureError?.message||'Run printChatGPTPDF.diagnose() in the original conversation.'}`);
      status('Preparing print layout…');
      const history=reportHistory();const ordering=orderEntries(entries,edges);
      const pendingExpansions=[...entries.values()].filter(e=>!e.expansion.complete).map(e=>({turn:e.key,...e.expansion}));
      const complete=history.complete&&!ordering.cycle&&!pendingExpansions.length&&!captureError;
      const warnings=[];
      if(cfg.editedDOM)warnings.push('Edited DOM mode: only recognizable mounted visible messages were exported; full conversation history was not verified. No scrolling or expansion was performed.');
      if(!history.complete)warnings.push(`History not verified: ${entries.size}/${known.size} observed turns; expected ${history.expected??'unknown'}; missing ${history.missing.join(', ')||'none observed'}; index gaps ${history.gapCount}; stable full scan ${history.bounds&&history.stable}; unstable IDs ${unidentified.size+conflicts.size}.`);
      if(ordering.cycle)warnings.push('Inconsistent turn ordering was detected.');
      if(pendingExpansions.length)warnings.push(`${pendingExpansions.length} turns contain recognized disclosures that could not be fully expanded.`);
      if(captureError)warnings.push(`Capture interrupted: ${captureError.message}`);
      const totals={frames:0,frozenFrames:0,crossOriginFrames:0,omittedFrames:0,failedCanvases:0,openShadows:0};
      for(const e of entries.values())for(const k of Object.keys(totals))totals[k]+=e.stats[k];
      if(totals.crossOriginFrames)warnings.push(`${totals.crossOriginFrames} frames could not be inspected; sandboxed native previews may be blank.`);
      if(totals.omittedFrames||totals.failedCanvases)warnings.push(`${totals.omittedFrames} embedded frames omitted; ${totals.failedCanvases} canvases unreadable.`);
      const toolbar=make(doc,'div','gp-toolbar');const btn=make(doc,'button',null,complete?'Print / Save as PDF':'Print anyway / Save as PDF');btn.addEventListener('click',()=>out.print());toolbar.append(btn,make(doc,'span',null,`${entries.size} turns · ${complete?'DOM checks passed':'Review required'}`));main.append(toolbar);
      const warning=make(doc,'aside','gp-warning');if(warnings.length){warning.textContent=warnings.join(' ');main.append(warning);}
      if(cfg.title)main.append(make(doc,'h1','gp-title',chatTitle));
      const frag=doc.createDocumentFragment();
      for(const e of ordering.ordered){const article=make(doc,'article','gp-entry');article.dataset.role=e.role;article.dataset.turnKey=e.key;if(cfg.showMessageRoles)article.append(make(doc,'div','gp-author',e.role==='user'?cfg.userLabel:cfg.assistantLabel));const body=make(doc,'div','gp-body');body.append(e.node);article.append(body);frag.append(article);}
      main.append(frag);
      status('Loading styles, fonts, images and previews…');
      await styleReady(doc);await timeout(doc.fonts?.ready||Promise.resolve(),5000);await waitImages(doc,cfg.imageWait);
      if(cfg.captureArtifacts&&cfg.artifactWait&&totals.frames)await delay(cfg.artifactWait);
      const layoutRepairs=repairLayouts(doc,main);if(layoutRepairs)repairLayouts(doc,main);
      // Detect repeated IDs; they may cause SVG fragment references to resolve to the wrong turn.
      // Report rather than rewriting potentially meaningful math/widget IDs.
      const ids=new Set();let duplicateIds=0;for(const el of main.querySelectorAll('[id]')){if(ids.has(el.id))duplicateIds++;ids.add(el.id);}
      const failedImages=[...doc.images].filter(i=>!i.complete||i.naturalWidth===0).length;
      if(failedImages){warnings.push(`${failedImages} images failed to load or timed out.`);warning.textContent=warnings.join(' ');if(!warning.isConnected)main.insertBefore(warning,toolbar.nextSibling);}
      statusNode.remove();
      const result={window:out,editedDOM:cfg.editedDOM,captured:entries.size,observed:known.size,expected:history.expected,complete,messagesComplete:history.complete,expansionsComplete:!pendingExpansions.length,verification:history.verification,passes,expandedClicks:clicks,missing:history.missing,indexGaps:history.gaps,gapCount:history.gapCount,pendingExpansions,conflicts:[...conflicts],unidentified:[...unidentified],failedImages,layoutRepairs,duplicateIds,...totals,warnings};
      printChatGPTPDF.lastResult=result;log(result);
      if(control.cancel||out.closed)return {canceled:true};
      out.focus();if(cfg.printAutomatically&&(complete||cfg.allowPartial))out.print();else if(cfg.printAutomatically)console.warn(PREFIX,'Automatic printing skipped; review the preview or set allowPartial:true.');
      return result;
    }catch(e){if(!out.closed){status(`Export stopped: ${e.message}`);}throw e;}
    finally{active=null;}
  }
  window.printChatGPTPDF=printChatGPTPDF;
  window.cancelChatGPTPDF=()=>{if(active){active.cancel=true;return true;}return false;};
  printChatGPTPDF.diagnose=()=>{
    const candidates=rows(true).map(el=>({role:roleOf(el),tag:el.localName,marker:[...el.attributes].filter(a=>a.name.startsWith('data-')).map(a=>a.name).join(', '),textLength:text(el.textContent).length,images:el.querySelectorAll('img').length,tables:el.querySelectorAll('table').length,graphics:el.querySelectorAll('svg,canvas').length}));
    console.table(candidates);return {count:candidates.length,candidates};
  };
  printChatGPTPDF.help=help;printChatGPTPDF.validate=validate;printChatGPTPDF.defaults=CONFIG;printChatGPTPDF.lastResult=null;
  log('Registered printChatGPTPDF(). Options: printChatGPTPDF.help().');
})();















// ---------------------------------------------------------------------------
// USER CONFIGURATION — edit before pasting. Runs automatically.
// ---------------------------------------------------------------------------
printChatGPTPDF({
  page: 'A4',
  margin: '5mm',
  landscape: false,
  theme: 'light',
  editedDOM: false, // false = normal full-history export
  scan: true, // ignored in editedDOM mode
  retries: 2,
  expand: true,
  expandDelay: 150,
  expandWait: 170,
  expandRetries: 3,
  includeReasoning: true,
  includeSources: true,
  captureArtifacts: true,
  allowPartial: false,
  printAutomatically: true
}).catch(error => console.error('[ChatGPT PDF] Export failed:',error));
