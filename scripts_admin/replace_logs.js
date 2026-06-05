const fs = require('fs');
const path = require('path');

const targetDir = path.join(__dirname, '../server');
const loggerRequire = `const logger = require('./utils/logger');`; // This path will vary depending on depth, so we'll adjust it

function walk(dir) {
    let results = [];
    const list = fs.readdirSync(dir);
    list.forEach(file => {
        file = path.join(dir, file);
        const stat = fs.statSync(file);
        if (stat && stat.isDirectory()) { 
            if (!file.includes('node_modules')) {
                results = results.concat(walk(file));
            }
        } else { 
            if (file.endsWith('.js')) {
                results.push(file);
            }
        }
    });
    return results;
}

const files = walk(targetDir);

files.forEach(file => {
    let content = fs.readFileSync(file, 'utf8');
    let changed = false;

    if (content.includes('console.log(') || content.includes('console.error(') || content.includes('console.warn(')) {
        
        // Very basic replace. In a real scenario, AST is safer.
        content = content.replace(/console\.log\((.*?)\);?/g, (match, p1) => {
            return `logger.info('system', ${p1});`;
        });
        
        content = content.replace(/console\.error\((.*?)\);?/g, (match, p1) => {
            return `logger.error('system', ${p1});`;
        });

        content = content.replace(/console\.warn\((.*?)\);?/g, (match, p1) => {
            return `logger.warn('system', ${p1});`;
        });

        // Inject logger require if not present
        if (!content.includes(`require('`) && !content.includes(`logger.info`)) {
            // determine relative path
            const depth = file.replace(targetDir, '').split(path.sep).length - 2;
            const prefix = depth > 0 ? '../'.repeat(depth) : './';
            const reqStr = `const logger = require('${prefix}utils/logger');\n`;
            content = reqStr + content;
        }

        changed = true;
    }

    if (changed) {
        fs.writeFileSync(file, content, 'utf8');
    }
});
console.log('Reemplazo de logs completado.');
