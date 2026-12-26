// Every name the code uses has to exist. There is no build step that would notice one that
// does not: the line only fails when somebody gets there. R729 went out with a variable that
// had been removed in one place and was still used in another, and for players who skip the
// READY card the first grenade ended the game.
//
// Run: node tools/undeclared-names.mjs   (a few seconds; part of npm test)
import { readdirSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const files = ['src', 'api', 'electron'].flatMap((dir) => readdirSync(resolve(root, dir))
    .filter((f) => f.endsWith('.js')).map((f) => resolve(root, dir, f)));
// Cannot find name, the same with a suggestion, shorthand property without a value,
// and used before its own declaration.
const FATAL = new Set([2304, 2552, 18004, 2448]);
const program = ts.createProgram(files, {
    allowJs: true, checkJs: true, noEmit: true, skipLibCheck: true,
    target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
    lib: ['lib.esnext.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts'],
});
const NODE = /'(process|Buffer|global|__dirname|require)'/;      // api/ and electron/ run in Node
const found = files.flatMap((file) => program.getSemanticDiagnostics(program.getSourceFile(file))
    .filter((d) => FATAL.has(d.code))
    .map((d) => {
        const { line } = d.file.getLineAndCharacterOfPosition(d.start);
        return { file: relative(root, file), line: line + 1, text: ts.flattenDiagnosticMessageText(d.messageText, ' ') };
    }))
    .filter((d) => d.file.startsWith('src') || !NODE.test(d.text));
for (const d of found) console.log(`${d.file}:${d.line}  ${d.text}`);
console.log(found.length ? `\n❌ ${found.length} name(s) that do not exist.` : `✅ Every name in ${files.length} files exists.`);
process.exit(found.length ? 1 : 0);
