document.querySelectorAll('[data-image]').forEach(button => {
  button.addEventListener('click', () => {
    const image = document.querySelector('#tour-image');
    image.src = 'screenshots/' + button.dataset.image + '.png';
    image.alt = button.textContent + ' screenshot';
    document.querySelectorAll('[data-image]').forEach(item => item.setAttribute('aria-pressed', String(item === button)));
  });
});

const coffeeDialog = document.querySelector('#coffee-dialog');
document.querySelectorAll('[data-coffee]').forEach(button => button.addEventListener('click', () => coffeeDialog.showModal()));
document.querySelector('#coffee-close').addEventListener('click', () => coffeeDialog.close());
document.querySelector('#reset-preview').addEventListener('click', () => {
  const frame = document.querySelector('#planner-preview');
  frame.contentWindow.postMessage('era-preview-reset', '*');
});
