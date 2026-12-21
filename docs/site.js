const menuToggle = document.querySelector('.menu-toggle');
const navLinks = document.querySelector('#nav-links');
function closeMenu() {
  menuToggle.setAttribute('aria-expanded', 'false');
  navLinks.classList.remove('open');
}
menuToggle.addEventListener('click', () => {
  const open = menuToggle.getAttribute('aria-expanded') !== 'true';
  menuToggle.setAttribute('aria-expanded', String(open));
  navLinks.classList.toggle('open', open);
});
navLinks.querySelectorAll('a').forEach(link => link.addEventListener('click', closeMenu));
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && menuToggle.getAttribute('aria-expanded') === 'true') {
    closeMenu();
    menuToggle.focus();
  }
});
window.matchMedia('(min-width: 681px)').addEventListener('change', event => {
  if (event.matches) closeMenu();
});

document.querySelectorAll('[data-image]').forEach(button => {
  button.addEventListener('click', () => {
    const image = document.querySelector('#tour-image');
    image.src = 'screenshots/' + button.dataset.image + '.png';
    image.alt = button.textContent.trim() + ' screenshot';
    document.querySelectorAll('[data-image]').forEach(item => {
      item.setAttribute('aria-pressed', String(item === button));
    });
  });
});

const coffeeDialog = document.querySelector('#coffee-dialog');
document.querySelectorAll('[data-coffee]').forEach(button => {
  button.addEventListener('click', () => coffeeDialog.showModal());
});
document.querySelector('#coffee-close').addEventListener('click', () => coffeeDialog.close());
document.querySelector('#reset-preview').addEventListener('click', () => {
  const frame = document.querySelector('#planner-preview');
  frame.contentWindow.postMessage('era-preview-reset', location.origin === 'null' ? '*' : location.origin);
});
