// Minimal local viewer for the mock .dc.html files, so they open straight from disk in a browser.
// It supports the subset the mocks use: <x-dc>, <helmet>, {{holes}}, <sc-for>, <sc-if>,
// onClick handlers, and a DCLogic class with setState.
(function () {
  class DCLogic {
    constructor(props) { this.props = props || {}; this.state = {}; }
    setState(patch) {
      const next = typeof patch === 'function' ? patch(this.state, this.props) : patch;
      this.state = Object.assign({}, this.state, next);
      if (this.__render) this.__render();
    }
    forceUpdate() { if (this.__render) this.__render(); }
  }
  window.DCLogic = DCLogic;

  const HOLE = /\{\{\s*([^}]+?)\s*\}\}/g;
  const WHOLE = /^\s*\{\{\s*([^}]+?)\s*\}\}\s*$/;

  function lookup(path, scope) {
    if (path === 'true') return true;
    if (path === 'false') return false;
    if (path === 'null') return null;
    if (/^-?\d+(\.\d+)?$/.test(path)) return Number(path);
    return path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), scope);
  }
  const interp = (s, scope) => s.replace(HOLE, (_, p) => { const v = lookup(p, scope); return v == null ? '' : String(v); });

  function renderNode(node, scope, out) {
    if (node.nodeType === Node.TEXT_NODE) { out.push(document.createTextNode(interp(node.nodeValue, scope))); return; }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const tag = node.localName;
    if (tag === 'sc-for') {
      const m = WHOLE.exec(node.getAttribute('list') || '');
      const list = (m ? lookup(m[1], scope) : []) || [];
      const as = node.getAttribute('as') || 'item';
      list.forEach((item, i) => {
        const s = Object.assign(Object.create(scope), { [as]: item, $index: i });
        node.childNodes.forEach(c => renderNode(c, s, out));
      });
      return;
    }
    if (tag === 'sc-if') {
      const m = WHOLE.exec(node.getAttribute('value') || '');
      if (m && lookup(m[1], scope)) node.childNodes.forEach(c => renderNode(c, scope, out));
      return;
    }
    const el = node.cloneNode(false);
    for (const attr of Array.from(node.attributes)) {
      const name = attr.name, val = attr.value;
      if (name.startsWith('hint-')) { el.removeAttribute(name); continue; }
      if (!val.includes('{{')) continue;
      const whole = WHOLE.exec(val);
      if (name.startsWith('on') && whole) {
        el.removeAttribute(name);
        const fn = lookup(whole[1], scope);
        if (typeof fn === 'function') el.addEventListener(name.slice(2).toLowerCase(), fn);
        continue;
      }
      if (whole) {
        const v = lookup(whole[1], scope);
        if (name === 'checked' || name === 'disabled' || name === 'selected') {
          if (v) el.setAttribute(name, ''); else el.removeAttribute(name);
          el[name] = !!v;
        } else if (v == null || v === false && !name.startsWith('aria-')) {
          el.removeAttribute(name);
        } else {
          el.setAttribute(name, String(v));
        }
      } else {
        el.setAttribute(name, interp(val, scope));
      }
    }
    const kids = [];
    node.childNodes.forEach(c => renderNode(c, scope, kids));
    kids.forEach(k => el.appendChild(k));
    out.push(el);
  }

  function boot() {
    const host = document.querySelector('x-dc');
    if (!host) return;
    const tpl = document.createElement('template');
    tpl.innerHTML = host.innerHTML;
    host.innerHTML = '';
    const helmet = tpl.content.querySelector('helmet');
    if (helmet) { Array.from(helmet.childNodes).forEach(n => document.head.appendChild(n)); helmet.remove(); }

    const script = document.querySelector('script[type="text/x-dc"]');
    let props = {};
    try {
      const decl = JSON.parse(script.getAttribute('data-props') || '{}');
      for (const k in decl) if (k[0] !== '$' && decl[k] && 'default' in decl[k]) props[k] = decl[k].default;
    } catch (e) { /* ignore */ }
    const Component = new Function('DCLogic', script.textContent + '\n;return Component;')(DCLogic);
    const inst = new Component(props);

    inst.__render = () => {
      const scope = inst.renderVals ? inst.renderVals() : {};
      const out = [];
      tpl.content.childNodes.forEach(c => renderNode(c, scope, out));
      host.replaceChildren(...out);
    };
    if (inst.componentDidMount) setTimeout(() => inst.componentDidMount(), 0);
    inst.__render();
  }
  // Hide the raw template until it has been rendered.
  document.documentElement.style.visibility = 'hidden';
  document.addEventListener('DOMContentLoaded', () => { boot(); document.documentElement.style.visibility = ''; });
})();
