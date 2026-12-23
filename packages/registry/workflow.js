// 登记库的自动流程从这里进来：node packages/registry/workflow.js check 或 merge
import fs from 'node:fs';
import { createGitHub } from './github.js';
import { checkPull, mergePull } from './review.js';

const { GITHUB_EVENT_PATH: eventFile, GITHUB_TOKEN: token } = process.env;
const event = JSON.parse(fs.readFileSync(eventFile, 'utf8'));
const github = createGitHub({ token });

if (process.argv[2] === 'check') {
  if (!await checkPull(event, github, console.log)) process.exitCode = 1;
} else {
  console.log(await mergePull(event, github));
}
