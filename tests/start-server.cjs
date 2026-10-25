const {spawn} = require('node:child_process');
const path = require('node:path');
const python = process.env.TEST_PYTHON || path.join(process.cwd(), '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
const child = spawn(python, ['tests/browser_server.py'], {stdio: 'inherit'});
child.on('error', error => { console.error(error.message); process.exit(1); });
child.on('exit', code => process.exit(code || 0));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => {child.kill(); process.exit(0);});
