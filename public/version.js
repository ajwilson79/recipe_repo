// Shows which build is running at the bottom of every page
fetch('/api/version')
  .then(res => (res.ok ? res.json() : Promise.reject()))
  .then(({ version, commit, built }) => {
    const footer = document.createElement('footer');
    footer.className = 'app-version';
    footer.textContent = [`Version ${version}`, commit ? `build ${commit}` : 'local run', built]
      .filter(Boolean)
      .join(' · ');
    document.body.appendChild(footer);
  })
  .catch(() => { /* the page works without it */ });
