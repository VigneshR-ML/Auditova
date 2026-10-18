/* Explicit landing actions only. External links and native fetch remain untouched. */
(() => {
  const allowed = new Set(['new-case','sign-in','sign-up','pricing','sources','methodology','showcase-public','compare','docket']);
  let integrated = false;
  try { integrated = parent !== window && parent.location.origin === location.origin; } catch (_) { /* Standalone/cross-origin preview uses real links. */ }
  document.addEventListener('click', event => {
    const link = event.target.closest?.('a[data-app-view]');
    if (!link || !integrated || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const view = link.dataset.appView;
    if (!allowed.has(view)) return;
    event.preventDefault();
    parent.postMessage({ type: 'auditova:landing:navigate', view }, location.origin);
  });
  const form = document.getElementById('auditova-waitlist');
  const production = location.hostname === 'app.auditova.cloud';
  if (!form || !(integrated || production)) return;
  form.hidden = false;
  document.getElementById('preview-access').hidden = true;
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const button = form.querySelector('[type=submit]');
    if (button.disabled || !form.reportValidity()) return;
    const status = form.querySelector('[role=status]');
    const data = new FormData(form);
    const body = JSON.stringify({email:String(data.get('email')||'').trim(),useCase:String(data.get('useCase')||'').trim(),consent:data.get('consent')==='on',source:'landing'});
    if (form.dataset.body !== body) {form.dataset.body=body;form.dataset.key=crypto.randomUUID();}
    button.disabled = true; form.setAttribute('aria-busy','true'); status.textContent='Submitting your request…';
    try {
      const response = await fetch('/api/public/waitlist', {method:'POST',headers:{'content-type':'application/json','idempotency-key':form.dataset.key},body});
      const result = await response.json().catch(()=>null);
      if (!response.ok) throw new Error(result?.error?.message || 'We could not add you to the waitlist. Please try again.');
      form.reset();delete form.dataset.body;delete form.dataset.key;
      status.textContent='You are on the waitlist. We will contact you as beta access expands.';
      if(integrated)parent.postMessage({type:'auditova:landing:waitlist-success'},location.origin);
    } catch(error) { status.textContent=error.message || 'Connection interrupted. Please try again.'; }
    finally { button.disabled=false;form.removeAttribute('aria-busy'); }
  });
})();