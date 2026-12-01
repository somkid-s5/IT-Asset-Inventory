(() => {
  const key = "__sysopsUnsavedNavigationGuard";
  const existing = window[key];
  if (existing?.installed) return;

  const guard = existing ?? { dirty: false, route: null };
  guard.installed = true;
  window[key] = guard;

  window.addEventListener(
    "popstate",
    (event) => {
      const current = window[key];
      if (!current?.dirty || !current.route) return;
      if (window.confirm("You have unsaved changes. Discard them?")) return;

      event.stopImmediatePropagation();
      window.history.pushState(current.route.state, "", current.route.url);
    },
    true,
  );
})();
