import { isMotionReduced, MOTION_CHANGE } from './motion.js';

// Presentation only: the caller commits navigation and keeps exactly one live panel visible.
export function createSectionMotion({ document: doc, getRoot }) {
  let generation = 0, transition = null, pending = null, disposed = false;
  let decorated = [];
  let animations = [];

  function restore() {
    for (const { element, name, classes } of decorated) {
      element.style.setProperty('view-transition-name', name);
      element.style.setProperty('view-transition-class', classes);
    }
    decorated = [];
    delete doc.documentElement.dataset.sectionTransition;
    doc.documentElement.style.removeProperty('--section-x');
    doc.documentElement.style.removeProperty('--section-y');
  }

  function cancel() {
    transition?.skipTransition();
    transition = null;
    pending?.resolve();
    pending = null;
    animations.forEach(animation => animation.cancel());
    animations = [];
    restore();
  }

  function cards() {
    const panel = getRoot()?.querySelector('[role="tabpanel"][data-state="active"]');
    if (!panel || !doc.defaultView?.CSS?.supports?.('view-transition-name', 'match-element')) return;
    const nodes = [...panel.querySelectorAll('[data-slot="section-header"], .ml-surface')]
      .filter(element => !panel.contains(element.parentElement?.closest('.ml-surface')))
      .slice(0, 7);
    nodes.forEach((element, index) => {
      decorated.push({ element, name: element.style.getPropertyValue('view-transition-name'), classes: element.style.getPropertyValue('view-transition-class') });
      element.style.setProperty('view-transition-name', 'match-element');
      element.style.setProperty('view-transition-class', `ml-section-card ml-section-step-${index}`);
    });
  }

  function run({ from, to, commit, immediate = false }) {
    if (disposed) return;
    const token = ++generation;
    cancel();
    const order = ['history', 'downloads', 'posting', 'saving', 'storage', 'embed', 'notifications', 'updates', 'debug', 'about'];
    const horizontal = ['saving', 'storage'].includes(from) && ['saving', 'storage'].includes(to);
    const direction = order.indexOf(to) > order.indexOf(from) ? 1 : -1;
    if (immediate || isMotionReduced(doc) || doc.hidden || doc.documentElement.hasAttribute('data-theme-transition') || !getRoot()) {
      commit();
      return;
    }
    if (!doc.startViewTransition) {
      pending = { to, resolve() {}, fallback: { horizontal, direction } };
      commit();
      return;
    }
    doc.documentElement.dataset.sectionTransition = horizontal ? 'horizontal' : 'vertical';
    doc.documentElement.style.setProperty('--section-x', horizontal ? String(direction) : '0');
    doc.documentElement.style.setProperty('--section-y', horizontal ? '0' : String(direction));
    cards();
    let committed = false;
    try {
      transition = doc.startViewTransition(() => {
        if (disposed || token !== generation) return;
        return new Promise(resolve => {
          pending = { to, resolve };
          committed = true;
          commit();
        });
      });
      transition.ready.catch(() => {});
      const finish = () => {
        if (token !== generation) return;
        transition = null;
        pending = null;
        restore();
      };
      transition.finished.then(finish, finish);
    } catch {
      cancel();
      if (!committed) commit();
    }
  }

  function committed(section) {
    if (!pending || pending.to !== section) return;
    const { resolve, fallback } = pending;
    pending = null;
    if (fallback) {
      const panel = getRoot()?.querySelector('[role="tabpanel"][data-state="active"]');
      if (panel?.animate) {
        const shift = fallback.horizontal ? `translateX(${fallback.direction * 12}px)` : `translateY(${fallback.direction * 10}px)`;
        const animation = panel.animate([{ opacity: 0, transform: shift }, { opacity: 1, transform: 'none' }], { duration: 200, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
        animations.push(animation);
        animation.finished.then(() => { animations = animations.filter(item => item !== animation); }, () => {});
      }
    } else cards();
    resolve();
  }

  const reduce = () => { if (isMotionReduced(doc)) cancel(); };
  const hide = () => { if (doc.hidden) cancel(); };
  doc.addEventListener(MOTION_CHANGE, reduce);
  doc.addEventListener('visibilitychange', hide);
  return { run, committed, dispose() {
    disposed = true;
    generation++;
    cancel();
    doc.removeEventListener(MOTION_CHANGE, reduce);
    doc.removeEventListener('visibilitychange', hide);
  } };
}
