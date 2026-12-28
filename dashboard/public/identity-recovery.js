(() => {
  if (location.origin !== "https://inspiencontent.netlify.app" || location.pathname !== "/") return;
  const tokens = new URLSearchParams(location.hash.slice(1)).getAll("recovery_token");
  if (tokens.length !== 1 || !/^[A-Za-z0-9_-]{1,512}$/.test(tokens[0])) return;

  const login = new URL("https://deploy-preview-1--inspiencontent.netlify.app/login.html");
  login.searchParams.set("return", "/technical/");
  login.hash = new URLSearchParams({ recovery_token: tokens[0] }).toString();
  history.replaceState(null, "", location.pathname + location.search);
  location.replace(login.href);
})();
