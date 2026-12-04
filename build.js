// Inlines src/core.js into src/app.html -> dist/index.html
const fs = require('fs');
const path = require('path');
const core = fs.readFileSync(path.join(__dirname, 'src/core.js'), 'utf8');
const html = fs.readFileSync(path.join(__dirname, 'src/app.html'), 'utf8');
fs.mkdirSync(path.join(__dirname, 'dist'), { recursive: true });
fs.writeFileSync(path.join(__dirname, 'dist/index.html'), html.replace('/*__CORE__*/', () => core));
for (const f of fs.readdirSync(path.join(__dirname, 'src/pwa'))) fs.copyFileSync(path.join(__dirname, 'src/pwa', f), path.join(__dirname, 'dist', f));
console.log('built dist/ (index.html + PWA files)');
