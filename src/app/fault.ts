// Imported before everything else. If the app cannot start at all, the page says so instead of staying blank.
addEventListener('error', event => {
  if (!event.error || document.querySelector('main')) return;
  const title = document.createElement('h1');
  title.textContent = 'High Water Mark could not start in this browser';
  const text = document.createElement('p');
  text.textContent = 'Nothing was sent or changed. Reloading the page or using a current version of another browser may help.';
  const main = document.createElement('main');
  main.className = 'fault';
  main.append(title, text);
  document.body.replaceChildren(main);
});
