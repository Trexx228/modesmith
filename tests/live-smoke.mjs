import { verifyLocalSkills, searchLocalSkills, BUILTIN_SKILLS_DIR } from '../src/skills.mjs';
import { runHostCommand } from '../src/exec.mjs';

async function liveSkills() {
  const verified = verifyLocalSkills({ skillsDir: BUILTIN_SKILLS_DIR });
  if (!verified.ok) throw new Error(`целостность встроенных скиллов нарушена: ${JSON.stringify(verified.issues)}`);
  const found = searchLocalSkills({ skillsDir: BUILTIN_SKILLS_DIR, query: 'public repository workflow pull request release' });
  if (!found.some((item) => item.id === 'public-repo-workflow')) throw new Error('public-repo-workflow не найден локально');
  return { skills: 'ok', checked: verified.checked };
}

async function liveHostExec() {
  const run = await runHostCommand({
    command: `node -e "console.log('exec-ok')"`,
    rootDir: process.cwd(),
    timeoutMs: 15000,
  });
  if (run.exitCode !== 0 || !String(run.stdout).includes('exec-ok')) {
    throw new Error(`host exec не выполнил команду: ${run.stderr || run.stdout}`);
  }
  return { hostExec: 'ok' };
}

const report = { ...(await liveSkills()), ...(await liveHostExec()) };
console.log(JSON.stringify(report, null, 2));
