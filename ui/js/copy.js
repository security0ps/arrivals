// Copy buttons on the pages served by PHP (read key): <button data-copy="id-of-element">
document.querySelectorAll('button[data-copy]').forEach((btn) => {
  btn.hidden = false;
  btn.addEventListener('click', async () => {
    const text = document.getElementById(btn.dataset.copy)?.textContent ?? '';
    try {
      await navigator.clipboard.writeText(text);
      btn.textContent = 'Copied';
    } catch {
      btn.textContent = 'Select and copy by hand';
    }
    setTimeout(() => { btn.textContent = 'Copy'; }, 2000);
  });
});
