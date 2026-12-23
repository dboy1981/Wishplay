const canvas = document.querySelector('canvas');
const pen = canvas.getContext('2d');
let lit = false;

function draw() {
  pen.fillStyle = '#1b1730';
  pen.fillRect(0, 0, 320, 240);
  pen.fillStyle = lit ? '#ffc94d' : '#5b5478';
  pen.beginPath();
  pen.arc(160, 120, 40, 0, Math.PI * 2);
  pen.fill();
}

canvas.addEventListener('pointerdown', () => { lit = true; draw(); });
window.__GAME__ = { api: 1, state: () => ({ lit, done: lit }) };
draw();
