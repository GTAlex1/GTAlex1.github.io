// A deliberately small Markdown dialect. Build DOM nodes instead of interpreting HTML.
const LIMIT = 10_000;
const enc = text => text.replace(/([\\*_~#`])/g, '\\$1');
const node = (doc, tag, klass) => {
    const n = doc.createElement(tag);
    if (klass) n.className = klass;
    return n;
};
const inline = (target, line) => {
    const doc = target.ownerDocument;
    let pos = 0, plain = '';
    const flush = () => {
        if (plain) target.append(doc.createTextNode(plain));
        plain = '';
    };
    while (pos < line.length) {
        if (line[pos] === '\\' && /[\\*_~#`]/.test(line[pos+1] || '')) {
            plain += line[pos+1];
            pos += 2;
            continue;
        }
        let format;
        for (const [marker, tag] of [['**','strong'],['__','strong'],['~~','s'],['*','em'],['_','em'],['`','code']]) {
            if (!line.startsWith(marker, pos)) continue;
            const re = marker === '`' ? line.indexOf(marker,pos+marker.length) : findClosing(line,marker,pos+marker.length);
            if (re > pos + marker.length) {
                format = [marker, tag, re]; break;
            }
        }
        if (!format) {
            plain += line[pos++];
            continue;
        }
        const [marker, tag, end] = format;
        flush();
        const span = doc.createElement(tag);
        const fragment = line.slice(pos+marker.length,end);
        if (tag === 'code') span.textContent = fragment;
        else inline(span,fragment);
        target.append(span);
        pos = end+marker.length;
    }
    flush();
};
function findClosing(text, marker, from) {
    for(let i=from; i<text.length; i++) {
        if(text[i] === '\\') { i++; continue; }
        if(text.startsWith(marker,i)) return i;
    }
    return -1;
}

export function renderPreparation(container, rawMarkdown = '') {
    const doc = container.ownerDocument;
    const out = doc.createDocumentFragment();
    let list, paragraph, fence;
    for (const line of String(rawMarkdown).replace(/\r\n?/g, '\n').split('\n')) {
        if (/^\s*```/.test(line)) {
            list = null; paragraph = null;
            if (fence) fence = null;
            else {
                const pre = doc.createElement('pre');
                fence = doc.createElement('code');
                pre.append(fence);
                out.append(pre);
            }
            continue;
        }
        if (fence) {
            if (fence.childNodes.length) fence.append('\n');
            fence.append(line);
            continue;
        }
        if (!line.trim()) { list = null; paragraph = null; continue; }
        const heading = /^(#{1,6})\s+(.+)$/.exec(line);
        const bullet = /^\s*(?:([-+*])|(\d+)\.)\s+(.+)$/.exec(line);
        if (heading) {
            list = null; paragraph = null;
            const h = doc.createElement('h'+ Math.max(2,heading[1].length));
            inline(h, heading[2]); out.append(h);
        } else if (bullet) {
            paragraph = null;
            const tag = bullet[2] ? 'OL' : 'UL';
            if (list?.tagName !== tag) {
                list = doc.createElement(tag.toLowerCase());
                if (bullet[2] && +bullet[2] < 1000 && bullet[2] !== '1') list.start = +bullet[2];
                out.append(list);
            }
            const li = doc.createElement('li');
            inline(li,bullet[3]); list.append(li);
        } else {
            list = null;
            if (!paragraph) {
                paragraph = doc.createElement('p');
                out.append(paragraph);
            } else paragraph.append(doc.createElement('br'));
            inline(paragraph,line);
        }
    }
    container.replaceChildren(out);
}

function toInline(n) {
    if (n.nodeType === 3) return enc(n.nodeValue || '').replace(/\u00a0/g, ' ');
    const text = [...n.childNodes].map(toInline).join('');
    if (n.nodeName === 'BR') return '\n';
    if (!text.trim()) return text;
    switch (n.nodeName) {
        case 'B': case 'STRONG': return '**'+text+'**';
        case 'I': case 'EM': return '*'+text+'*';
        case 'S': case 'STRIKE': case 'DEL': return '~~'+text+'~~';
        case 'CODE': return '`'+text+'`';
        default: return text;
    }
}
function serialize(root) {
    const blockTags = new Set(['P','DIV','PRE','OL','UL','H1','H2','H3','H4','H5','H6']);
    const blocks = [];
    let line = '';
    const flush = () => { if (line.trim()) blocks.push(line.trimEnd()); line = ''; };
    for (const n of root.childNodes) {
        if (!blockTags.has(n.nodeName)) {
            line += toInline(n);
            continue;
        }
        flush();
        const tag = n.nodeName;
        if ((tag === 'P' || tag === 'DIV') && [...n.children].some(child => blockTags.has(child.nodeName))) {
            // Chromium can put a newly formatted list inside its original paragraph.
            const nested = serialize(n);
            if (nested) blocks.push(nested);
            continue;
        }
        const text = toInline(n).trim();
        if (tag === 'OL' || tag === 'UL') {
            const start = tag === 'OL' ? n.start : 1;
            const lines = [...n.children].filter(child => child.nodeName === 'LI')
                .map((child,index) => (tag === 'OL' ? (start+index)+'. ' : '- ')+toInline(child).trim().replace(/\n+/g,' '));
            if (lines.length) blocks.push(lines.join('\n'));
        } else if (tag === 'PRE') {
            blocks.push('```\n'+n.textContent+'\n```');
        } else if (/^H[1-6]$/.test(tag) && text) {
            blocks.push('#'.repeat(Number(tag[1]))+' '+text);
        } else if (text) {
            blocks.push(text);
        }
    }
    flush();
    return blocks.join('\n\n').trim();
}

export function mountRecipeEditor(container, rawMarkdown = '') {
    const doc = container.ownerDocument;
    const toolbar = node(doc,'div','recipe-editor-toolbar');
    const editable = node(doc,'div','recipe-editor-body');
    const status = node(doc,'p','recipe-editor-status');
    const picker = doc.createElement('input');
    const edit = state => {
        source = state;
        dirty = false;
        renderPreparation(editable,source);
        if (!editable.firstChild) editable.append(doc.createElement('p'));
    };
    let source = '', dirty = false, rememberedRange;
    toolbar.setAttribute('role','group');
    toolbar.setAttribute('aria-label','Formato de la preparación');
    editable.contentEditable = 'true';
    editable.setAttribute('role','textbox');
    editable.setAttribute('aria-multiline','true');
    editable.setAttribute('aria-label','Preparación');
    editable.dataset.placeholder = 'Escribe los pasos de la receta…';
    status.setAttribute('role','status');
    picker.type = 'file';
    picker.accept = '.md,.markdown,text/markdown';
    picker.hidden = true;
    const focusEditor = () => { editable.focus(); };
    const getDraft = () => dirty ? serialize(editable) : source;
    const markDirty = () => { dirty = true; status.textContent = ''; };
    function saveRange() {
        const s = doc.getSelection();
        if (s?.rangeCount && editable.contains(s.anchorNode) && editable.contains(s.focusNode)) {
            rememberedRange = s.getRangeAt(0).cloneRange();
        }
    }
    function run(command, value = null) {
        saveRange();
        focusEditor();
        if(rememberedRange && editable.contains(rememberedRange.commonAncestorContainer)) {
            const selection = doc.getSelection();
            selection.removeAllRanges();
            selection.addRange(rememberedRange);
        }
        if(doc.execCommand(command,false,value)) markDirty();
        saveRange();
    }
    function control(label, action) {
        const button = doc.createElement('button');
        button.type = 'button';
        button.textContent = label;
        button.addEventListener('pointerdown', e => {
            if (e.pointerType === 'mouse') e.preventDefault();
        });
        button.addEventListener('click',action);
        toolbar.append(button);
    }
    control('Texto', () => run('formatBlock','p'));
    control('Título', () => run('formatBlock','h2'));
    control('Negrita', () => run('bold'));
    control('Cursiva', () => run('italic'));
    control('Viñetas', () => run('insertUnorderedList'));
    control('Numeración', () => run('insertOrderedList'));
    control('Deshacer', () => run('undo'));
    control('Importar .md', () => picker.click());
    picker.addEventListener('change',async () => {
        const file = picker.files?.[0];
        picker.value = '';
        if(!file) return;
        try {
            if(!/\.(?:md|markdown)$/i.test(file.name)) throw Error('Elige un archivo Markdown (.md).');
            if(file.size > LIMIT*4 + 3) throw Error('El archivo supera el límite de 10.000 caracteres.');
            const next = (await file.text()).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
            if(!next.trim()) throw Error('El archivo está vacío.');
            if(next.length > LIMIT) throw Error('El archivo supera el límite de 10.000 caracteres.');
            const current = getDraft().trim();
            if(current && current !== next.trim() && !doc.defaultView.confirm('¿Sustituir el texto de preparación por el archivo Markdown?')) return;
            rememberedRange = null;
            edit(next);
            status.textContent = 'Archivo importado. Guarda la receta para conservarlo.';
            focusEditor();
        } catch (error) {
            status.textContent = error.message || 'No se pudo importar el archivo.';
        }
    });
    editable.addEventListener('input',markDirty);
    editable.addEventListener('keyup',saveRange);
    editable.addEventListener('pointerup',saveRange);
    editable.addEventListener('focusout',saveRange);
    editable.addEventListener('paste', e => {
        e.preventDefault();
        const text = e.clipboardData?.getData('text/plain') || '';
        if (text) run('insertText',text);
    });
    editable.addEventListener('drop',e => e.preventDefault());
    container.replaceChildren(toolbar,editable,picker,status);
    edit(String(rawMarkdown || ''));
    return {
        getMarkdown() {
            const draft = getDraft();
            if(draft.length > LIMIT) throw Error('La preparación no puede superar los 10.000 caracteres.');
            return draft;
        },
        focus: focusEditor
    };
}

