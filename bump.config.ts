import { execFileSync } from 'node:child_process'
import { defineConfig } from 'bumpp'

function runJj(cwd: string, args: string[]) {
  execFileSync('jj', ['--no-pager', ...args], { cwd, stdio: 'inherit' })
}

function queryJj(cwd: string, args: string[]) {
  return execFileSync('jj', ['--no-pager', '--ignore-working-copy', ...args], {
    cwd,
    encoding: 'utf8',
  }).trim()
}

export default defineConfig({
  commit: false,
  tag: false,
  push: false,
  noGitCheck: false,
  execute({ options, state }) {
    const { cwd } = options
    const isWorkingCopyClean =
      queryJj(cwd, ['log', '-r', '@', '--no-graph', '-T', 'if(empty && description == "", "true", "false")']) === 'true'
    const isOnMainLineage = queryJj(cwd, ['log', '-r', 'present(main) & ::@-', '--no-graph', '-T', 'commit_id']) !== ''

    if (!isWorkingCopyClean || !isOnMainLineage) {
      if (state.updatedFiles.length > 0) {
        execFileSync('git', ['checkout', '--', ...state.updatedFiles], { cwd, stdio: 'inherit' })
      }
      throw new Error(
        !isWorkingCopyClean
          ? 'Jujutsu working copy (@) must be empty and undescribed before releasing.'
          : 'Current parent (@-) must be main or a descendant of main before releasing.',
      )
    }

    const tag = `v${state.newVersion}`
    runJj(cwd, ['commit', '-m', `chore: release ${tag}`])
    runJj(cwd, ['bookmark', 'set', 'main', '-r', '@-'])
    runJj(cwd, ['tag', 'set', tag, '-r', '@-'])
    runJj(cwd, ['git', 'push', '--bookmark', 'exact:main', '--tag', `exact:${tag}`])
  },
})
