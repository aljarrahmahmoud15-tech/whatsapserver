(() => {
  const fixedPin = '00000';
  const policyCopy = 'PIN موحد ثابت: 00000 · لا يمكن تغييره';
  function addPolicyStyle() {
    if (document.getElementById('captain-pin-policy-style')) return;
    const style = document.createElement('style');
    style.id = 'captain-pin-policy-style';
    style.textContent = '#captainPinDialog,[data-captain-pin]{display:none!important}';
    document.head.appendChild(style);
  }
  function addBadge(host) {
    if (!host || host.querySelector('.captain-pin-policy-badge')) return;
    const badge = document.createElement('span');
    badge.className = 'ops-muted captain-pin-policy-badge';
    badge.textContent = policyCopy;
    host.appendChild(badge);
  }
  function applyPolicy() {
    addPolicyStyle();
    const authMethod = document.getElementById('captain-auth-method');
    const pinInput = document.getElementById('captain-new-pin');
    if (authMethod) {
      authMethod.value = 'pin';
      authMethod.hidden = true;
      authMethod.setAttribute('aria-hidden', 'true');
    }
    if (pinInput) {
      pinInput.value = fixedPin;
      pinInput.hidden = true;
      pinInput.required = false;
      pinInput.setAttribute('aria-hidden', 'true');
    }
    if (authMethod || pinInput) addBadge(authMethod?.closest('.ops-actions') || pinInput?.closest('.ops-actions'));
    document.querySelectorAll('[data-captain-pin]').forEach((button) => addBadge(button.closest('.ops-actions') || button.parentElement));
    document.querySelectorAll('.hero-card p, #ops-content p').forEach((node) => {
      if (!node.dataset.captainPinCopy) {
        const old = node.textContent || '';
        if (old.includes('PIN من 5 أرقام') || old.includes('الرقم السري من 5 أرقام')) {
          node.textContent = old.replace(/(?:PIN|الرقم السري) من 5 أرقام/g, 'PIN الموحد الثابت 00000');
          node.dataset.captainPinCopy = 'fixed';
        }
      }
    });
  }
  document.addEventListener('click', (event) => {
    const trigger = event.target?.closest?.('[data-captain-pin]');
    if (!trigger) return;
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation?.();
  }, true);
  const start = () => {
    applyPolicy();
    new MutationObserver(applyPolicy).observe(document.body, { childList: true, subtree: true });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
})();
