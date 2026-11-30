/**
 * Dictionaries for the eight locale ids DSH ships. `zh` is the reference: new keys are
 * added there first, and `test/locales.test.ts` enforces one key set across all eight.
 */
export const LOCALE_IDS = ['zh', 'en', 'ja', 'es', 'fr', 'de', 'ru', 'pt'] as const

/** One dictionary: key → localized string. */
export type Dict = Record<string, string>

const zh: Dict = {
  'tab.title': 'Git 变更',
  'guide.title': 'Git 变更审阅',
  'guide.description': '查看工作区改动、逐文件 unified diff;只读,不会暂存或提交。',
  'panel.heading': 'Git 变更',
  'panel.refresh': '刷新',
  'panel.loading': '读取中…',
  'panel.loadingDiff': '加载 diff…',
  'panel.error': '失败:',
  'panel.empty': '工作区干净,没有未提交的改动。',
  'panel.untracked': '未跟踪',
  'panel.staged': '已暂存',
  'panel.worktree': '工作区',
  'panel.untrackedDiff': '未跟踪文件没有 diff;git 不把它和任何版本比较。',
  'panel.noDiff': '这一侧没有差异(改动可能在另一侧)。',
  'panel.truncated': 'diff 过大,已截断。',
  'panel.noSession': '没有可用的会话工作目录。',
  'command.label': '打开 Git 变更',
  'command.description': '在右侧栏查看当前工作区的 Git 改动与 diff。',
}

const en: Dict = {
  'tab.title': 'Git Review',
  'guide.title': 'Git Review',
  'guide.description': 'Inspect working-tree changes and per-file unified diffs. Read-only: nothing is staged or committed.',
  'panel.heading': 'Git changes',
  'panel.refresh': 'Refresh',
  'panel.loading': 'Reading…',
  'panel.loadingDiff': 'Loading diff…',
  'panel.error': 'Failed:',
  'panel.empty': 'The working tree is clean.',
  'panel.untracked': 'untracked',
  'panel.staged': 'staged',
  'panel.worktree': 'worktree',
  'panel.untrackedDiff': 'Untracked files have no diff: git has no version to compare them with.',
  'panel.noDiff': 'No differences on this side (the change may be on the other side).',
  'panel.truncated': 'The diff is too large and was truncated.',
  'panel.noSession': 'No session working directory is available.',
  'command.label': 'Open Git Review',
  'command.description': 'Show the working tree changes and diffs in the right sidebar.',
}

const ja: Dict = {
  'tab.title': 'Git 変更',
  'guide.title': 'Git 変更レビュー',
  'guide.description': '作業ツリーの変更とファイルごとの unified diff を表示します。読み取り専用です。',
  'panel.heading': 'Git の変更',
  'panel.refresh': '更新',
  'panel.loading': '読み込み中…',
  'panel.loadingDiff': 'diff を読み込み中…',
  'panel.error': '失敗:',
  'panel.empty': '作業ツリーに未コミットの変更はありません。',
  'panel.untracked': '未追跡',
  'panel.staged': 'ステージ済み',
  'panel.worktree': '作業ツリー',
  'panel.untrackedDiff': '未追跡ファイルには diff がありません。',
  'panel.noDiff': 'この側に差分はありません(反対側に変更がある可能性があります)。',
  'panel.truncated': 'diff が大きすぎるため切り詰めました。',
  'panel.noSession': '利用できるセッションの作業ディレクトリがありません。',
  'command.label': 'Git 変更を開く',
  'command.description': '右サイドバーで作業ツリーの変更と diff を表示します。',
}

const es: Dict = {
  'tab.title': 'Cambios Git',
  'guide.title': 'Revisión de Git',
  'guide.description': 'Consulta los cambios del árbol de trabajo y el diff unificado por archivo. Solo lectura.',
  'panel.heading': 'Cambios de Git',
  'panel.refresh': 'Actualizar',
  'panel.loading': 'Leyendo…',
  'panel.loadingDiff': 'Cargando diff…',
  'panel.error': 'Error:',
  'panel.empty': 'El árbol de trabajo está limpio.',
  'panel.untracked': 'sin seguimiento',
  'panel.staged': 'preparado',
  'panel.worktree': 'árbol de trabajo',
  'panel.untrackedDiff': 'Los archivos sin seguimiento no tienen diff.',
  'panel.noDiff': 'No hay diferencias en este lado (puede estar en el otro).',
  'panel.truncated': 'El diff es demasiado grande y se truncó.',
  'panel.noSession': 'No hay un directorio de trabajo de sesión disponible.',
  'command.label': 'Abrir cambios de Git',
  'command.description': 'Muestra los cambios del árbol de trabajo y los diffs en la barra lateral derecha.',
}

const fr: Dict = {
  'tab.title': 'Modifs Git',
  'guide.title': 'Revue Git',
  'guide.description': "Inspectez les modifications de l'arbre de travail et le diff unifié par fichier. Lecture seule.",
  'panel.heading': 'Modifications Git',
  'panel.refresh': 'Actualiser',
  'panel.loading': 'Lecture…',
  'panel.loadingDiff': 'Chargement du diff…',
  'panel.error': 'Échec :',
  'panel.empty': "L'arbre de travail est propre.",
  'panel.untracked': 'non suivi',
  'panel.staged': 'indexé',
  'panel.worktree': 'arbre de travail',
  'panel.untrackedDiff': "Les fichiers non suivis n'ont pas de diff.",
  'panel.noDiff': "Aucune différence de ce côté (elle peut être de l'autre côté).",
  'panel.truncated': 'Le diff est trop volumineux et a été tronqué.',
  'panel.noSession': "Aucun répertoire de travail de session n'est disponible.",
  'command.label': 'Ouvrir les modifications Git',
  'command.description': "Affiche les modifications de l'arbre de travail et les diffs dans la barre latérale droite.",
}

const de: Dict = {
  'tab.title': 'Git-Änderungen',
  'guide.title': 'Git-Review',
  'guide.description': 'Änderungen im Arbeitsbaum und pro Datei ein Unified Diff. Nur lesend.',
  'panel.heading': 'Git-Änderungen',
  'panel.refresh': 'Aktualisieren',
  'panel.loading': 'Lesen…',
  'panel.loadingDiff': 'Diff wird geladen…',
  'panel.error': 'Fehler:',
  'panel.empty': 'Der Arbeitsbaum ist sauber.',
  'panel.untracked': 'unverfolgt',
  'panel.staged': 'indexiert',
  'panel.worktree': 'Arbeitsbaum',
  'panel.untrackedDiff': 'Unverfolgte Dateien haben kein Diff.',
  'panel.noDiff': 'Auf dieser Seite keine Unterschiede (vielleicht auf der anderen).',
  'panel.truncated': 'Der Diff ist zu groß und wurde gekürzt.',
  'panel.noSession': 'Kein Arbeitsverzeichnis der Sitzung verfügbar.',
  'command.label': 'Git-Änderungen öffnen',
  'command.description': 'Zeigt Änderungen und Diffs im rechten Seitenbereich.',
}

const ru: Dict = {
  'tab.title': 'Изменения Git',
  'guide.title': 'Просмотр Git',
  'guide.description': 'Изменения рабочего дерева и unified diff по файлам. Только чтение.',
  'panel.heading': 'Изменения Git',
  'panel.refresh': 'Обновить',
  'panel.loading': 'Чтение…',
  'panel.loadingDiff': 'Загрузка diff…',
  'panel.error': 'Ошибка:',
  'panel.empty': 'Рабочее дерево чистое.',
  'panel.untracked': 'не отслеживается',
  'panel.staged': 'в индексе',
  'panel.worktree': 'рабочее дерево',
  'panel.untrackedDiff': 'У неотслеживаемых файлов нет diff.',
  'panel.noDiff': 'С этой стороны различий нет (возможно, с другой).',
  'panel.truncated': 'Diff слишком большой и был обрезан.',
  'panel.noSession': 'Нет доступного рабочего каталога сессии.',
  'command.label': 'Открыть изменения Git',
  'command.description': 'Показать изменения рабочего дерева и diff в правой панели.',
}

const pt: Dict = {
  'tab.title': 'Mudanças Git',
  'guide.title': 'Revisão Git',
  'guide.description': 'Veja as mudanças da árvore de trabalho e o diff unificado por arquivo. Somente leitura.',
  'panel.heading': 'Mudanças do Git',
  'panel.refresh': 'Atualizar',
  'panel.loading': 'Lendo…',
  'panel.loadingDiff': 'Carregando diff…',
  'panel.error': 'Falhou:',
  'panel.empty': 'A árvore de trabalho está limpa.',
  'panel.untracked': 'não rastreado',
  'panel.staged': 'no índice',
  'panel.worktree': 'árvore de trabalho',
  'panel.untrackedDiff': 'Arquivos não rastreados não têm diff.',
  'panel.noDiff': 'Nenhuma diferença deste lado (pode estar do outro).',
  'panel.truncated': 'O diff é grande demais e foi truncado.',
  'panel.noSession': 'Nenhum diretório de trabalho da sessão disponível.',
  'command.label': 'Abrir mudanças do Git',
  'command.description': 'Mostra as mudanças da árvore de trabalho e os diffs na barra lateral direita.',
}

/** All dictionaries, keyed by DSH locale id. */
export const DICTS: Record<(typeof LOCALE_IDS)[number], Dict> = { zh, en, ja, es, fr, de, ru, pt }
