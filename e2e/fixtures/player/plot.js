// A deck script kept as a file (deck.code[].file, in assets/code/).
function drawPlot() {
  var c = document.getElementById('plot')
  var g = c.getContext('2d')
  g.fillStyle = '#4cc2ff'
  for (var i = 0; i < 12; i++) g.fillRect(20 + i * 38, 220 - i * 16, 28, i * 16)
  document.body.dataset.plotted = 'yes'
}
setTimeout(function () { throw new Error('plot.js failed on purpose') }, 0)
