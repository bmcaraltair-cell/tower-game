const canvas = document.getElementById('view') as HTMLCanvasElement;
const ctx = canvas.getContext('2d');
if (ctx) {
  canvas.width = innerWidth;
  canvas.height = innerHeight;
  const g = ctx.createLinearGradient(0, 0, 0, canvas.height);
  g.addColorStop(0, '#9cc4e4');
  g.addColorStop(1, '#f3dcb8');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
}
