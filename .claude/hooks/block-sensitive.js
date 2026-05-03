// Blocks direct Claude edits to sensitive files that should only be changed manually
let data = '';
process.stdin.on('data', chunk => data += chunk);
process.stdin.on('end', () => {
  try {
    const input = JSON.parse(data);
    const filePath = (input.file_path || '').replace(/\\/g, '/');
    const basename = filePath.split('/').pop();
    const blocked = ['.env', 'package-lock.json'];
    if (blocked.includes(basename)) {
      process.stderr.write(
        `Blocked: Claude should not edit '${basename}' directly.\n` +
        (basename === '.env'
          ? 'Edit .env manually to protect your API keys.'
          : 'Run npm install to update package-lock.json.')
      );
      process.exit(2);
    }
  } catch (e) {}
  process.exit(0);
});
