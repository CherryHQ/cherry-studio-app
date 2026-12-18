import {
  BUILT_IN_FOOTPRINT_REPORT_SKILL_NAME,
  BUILT_IN_HTML_SKILL_NAME,
  BUILT_IN_SKILL_TITLES,
  type BuiltInSkillName,
} from '@cherrystudio/mobile-skills';

import type { AgentUserQuestions } from '@/shared/contracts/agent';
import type { AppLanguage } from '@/shared/utils/languages';

const copy: Record<
  AppLanguage,
  readonly [
    question: string,
    office: string,
    html: string,
    footprintReport: string,
    accept: string,
    decline: string,
  ]
> = {
  'zh-CN': [
    '为当前智能体启用 {{name}}？',
    '这是 Cherry Studio 的内置技能，可帮助制作可编辑的演示文稿、文档和表格。启用后会立即用于本次任务，之后仅为当前智能体保留。',
    '这是 Cherry Studio 的内置技能，可帮助制作独立的 HTML 网页文件。启用后会立即用于本次任务，之后仅为当前智能体保留。',
    '这是 Cherry Studio 的内置技能，可根据本地脱敏用量摘要生成杂志风格的日/周/月/年报与分享文案。启用后会立即用于本次任务，之后仅为当前智能体保留。',
    '启用并使用',
    '不用，不再询问',
  ],
  'zh-TW': [
    '要為目前的智能體啟用 {{name}} 嗎？',
    '這項 Cherry Studio 內建技能可協助製作可編輯的簡報、文件和試算表。啟用後會立即用於本次任務，之後只為目前的智能體保留。',
    '這項 Cherry Studio 內建技能可協助製作獨立的 HTML 網頁檔案。啟用後會立即用於本次任務，之後只為目前的智能體保留。',
    '這項 Cherry Studio 內建技能可依據本機去識別化用量摘要，生成雜誌風格的日／週／月／年報與分享文案。啟用後會立即用於本次任務，之後只為目前的智能體保留。',
    '啟用並使用',
    '不用，不再詢問',
  ],
  'en-US': [
    'Enable {{name}} for this agent?',
    'This built-in skill helps create editable presentations, documents and spreadsheets. It will be used now and stay enabled for this agent only.',
    'This built-in skill helps create standalone HTML pages. It will be used now and stay enabled for this agent only.',
    'This built-in skill helps craft editorial daily, weekly, monthly, and yearly AI footprint reports from a privacy-redacted local summary. It will be used now and stay enabled for this agent only.',
    'Enable and use',
    'No, don’t ask again',
  ],
  'de-DE': [
    '{{name}} für diesen Agenten aktivieren?',
    'Dieser integrierte Skill hilft beim Erstellen bearbeitbarer Präsentationen, Dokumente und Tabellen. Er wird jetzt genutzt und bleibt nur für diesen Agenten aktiv.',
    'Dieser integrierte Skill hilft beim Erstellen eigenständiger HTML-Seiten. Er wird jetzt genutzt und bleibt nur für diesen Agenten aktiv.',
    'Dieser integrierte Skill erstellt redaktionelle Tages-, Wochen-, Monats- und Jahresberichte aus einer lokal anonymisierten Nutzungsübersicht. Er wird jetzt genutzt und bleibt nur für diesen Agenten aktiv.',
    'Aktivieren und nutzen',
    'Nein, nicht erneut fragen',
  ],
  'ja-JP': [
    'このエージェントで {{name}} を有効にしますか？',
    '編集可能なスライド、文書、表計算ファイルを作成する組み込みスキルです。今回の作業ですぐに使用し、以降もこのエージェントだけで有効になります。',
    '単独で開ける HTML ファイルを作成する組み込みスキルです。今回の作業ですぐに使用し、以降もこのエージェントだけで有効になります。',
    'ローカルの匿名化された利用サマリーから、雑誌風の日報・週報・月報・年報を作成する組み込みスキルです。今回の作業ですぐに使用し、以降もこのエージェントだけで有効になります。',
    '有効にして使う',
    '使わない（今後は確認しない）',
  ],
  'ru-RU': [
    'Включить {{name}} для этого агента?',
    'Встроенный навык помогает создавать редактируемые презентации, документы и таблицы. Он будет использован сейчас и останется включённым только для этого агента.',
    'Встроенный навык помогает создавать автономные HTML-страницы. Он будет использован сейчас и останется включённым только для этого агента.',
    'Встроенный навык помогает оформлять журнальные дневные, недельные, месячные и годовые отчёты на основе локальной обезличенной сводки. Он будет использован сейчас и останется включённым только для этого агента.',
    'Включить и использовать',
    'Нет, больше не спрашивать',
  ],
  'el-GR': [
    'Να ενεργοποιηθεί το {{name}} για αυτόν τον πράκτορα;',
    'Η ενσωματωμένη δεξιότητα βοηθά στη δημιουργία επεξεργάσιμων παρουσιάσεων, εγγράφων και υπολογιστικών φύλλων. Θα χρησιμοποιηθεί τώρα και θα μείνει ενεργή μόνο για αυτόν τον πράκτορα.',
    'Η ενσωματωμένη δεξιότητα βοηθά στη δημιουργία αυτόνομων σελίδων HTML. Θα χρησιμοποιηθεί τώρα και θα μείνει ενεργή μόνο για αυτόν τον πράκτορα.',
    'Η ενσωματωμένη δεξιότητα βοηθά στη σύνταξη ημερήσιων, εβδομαδιαίων, μηνιαίων και ετήσιων αναφορών δραστηριότητας από τοπική ανωνυμοποιημένη σύνοψη. Θα χρησιμοποιηθεί τώρα και θα μείνει ενεργή μόνο για αυτόν τον πράκτορα.',
    'Ενεργοποίηση και χρήση',
    'Όχι, να μην ερωτηθώ ξανά',
  ],
  'es-ES': [
    '¿Activar {{name}} para este agente?',
    'Esta habilidad integrada ayuda a crear presentaciones, documentos y hojas de cálculo editables. Se usará ahora y quedará activa solo para este agente.',
    'Esta habilidad integrada ayuda a crear páginas HTML independientes. Se usará ahora y quedará activa solo para este agente.',
    'Esta habilidad integrada ayuda a redactar informes editoriales diarios, semanales, mensuales y anuales a partir de un resumen local anonimizado. Se usará ahora y quedará activa solo para este agente.',
    'Activar y usar',
    'No, no volver a preguntar',
  ],
  'fr-FR': [
    'Activer {{name}} pour cet agent ?',
    'Cette compétence intégrée aide à créer des présentations, des documents et des feuilles de calcul modifiables. Elle sera utilisée maintenant et restera active pour cet agent uniquement.',
    'Cette compétence intégrée aide à créer des pages HTML autonomes. Elle sera utilisée maintenant et restera active pour cet agent uniquement.',
    'Cette compétence intégrée aide à rédiger des bilans quotidiens, hebdomadaires, mensuels et annuels à partir d’un résumé local anonymisé. Elle sera utilisée maintenant et restera active pour cet agent uniquement.',
    'Activer et utiliser',
    'Non, ne plus demander',
  ],
  'pt-PT': [
    'Ativar o {{name}} para este agente?',
    'Esta competência integrada ajuda a criar apresentações, documentos e folhas de cálculo editáveis. Será utilizada agora e ficará ativa apenas para este agente.',
    'Esta competência integrada ajuda a criar páginas HTML autónomas. Será utilizada agora e ficará ativa apenas para este agente.',
    'Esta competência integrada ajuda a criar relatórios editoriais diários, semanais, mensais e anuais a partir de um resumo local anonimizado. Será utilizada agora e ficará ativa apenas para este agente.',
    'Ativar e utilizar',
    'Não, não voltar a perguntar',
  ],
  'ro-RO': [
    'Activați {{name}} pentru acest agent?',
    'Această funcție integrată ajută la crearea de prezentări, documente și foi de calcul editabile. Va fi folosită acum și va rămâne activă doar pentru acest agent.',
    'Această funcție integrată ajută la crearea de pagini HTML autonome. Va fi folosită acum și va rămâne activă doar pentru acest agent.',
    'Această funcție integrată ajută la redactarea rapoartelor zilnice, săptămânale, lunare și anuale dintr-un rezumat local anonimizat. Va fi folosită acum și va rămâne activă doar pentru acest agent.',
    'Activați și utilizați',
    'Nu, nu mai întreba',
  ],
  'vi-VN': [
    'Bật {{name}} cho tác nhân này?',
    'Kỹ năng tích hợp này giúp tạo bản trình chiếu, tài liệu và bảng tính có thể chỉnh sửa. Kỹ năng sẽ được dùng ngay và chỉ duy trì cho tác nhân này.',
    'Kỹ năng tích hợp này giúp tạo các trang HTML độc lập. Kỹ năng sẽ được dùng ngay và chỉ duy trì cho tác nhân này.',
    'Kỹ năng tích hợp này giúp tạo báo cáo dấu ấn AI theo ngày, tuần, tháng hoặc năm từ bản tóm tắt cục bộ đã ẩn danh. Kỹ năng sẽ được dùng ngay và chỉ duy trì cho tác nhân này.',
    'Bật và sử dụng',
    'Không, đừng hỏi lại',
  ],
  'tr-TR': [
    'Bu ajan için {{name}} etkinleştirilsin mi?',
    'Bu yerleşik beceri, düzenlenebilir sunumlar, belgeler ve elektronik tablolar oluşturmaya yardımcı olur. Şimdi kullanılacak ve yalnızca bu ajan için etkin kalacak.',
    'Bu yerleşik beceri, bağımsız HTML sayfaları oluşturmaya yardımcı olur. Şimdi kullanılacak ve yalnızca bu ajan için etkin kalacak.',
    'Bu yerleşik beceri, gizlilik açısından arındırılmış yerel özetten günlük, haftalık, aylık ve yıllık yapay zekâ ayak izi raporları oluşturmaya yardımcı olur. Şimdi kullanılacak ve yalnızca bu ajan için etkin kalacak.',
    'Etkinleştir ve kullan',
    'Hayır, tekrar sorma',
  ],
};

export function builtInSkillQuestion(
  language: AppLanguage,
  name: BuiltInSkillName,
): AgentUserQuestions {
  const [question, office, html, footprintReport, accept, decline] = copy[language];
  const description =
    name === BUILT_IN_HTML_SKILL_NAME
      ? html
      : name === BUILT_IN_FOOTPRINT_REPORT_SKILL_NAME
        ? footprintReport
        : office;
  return {
    questions: [
      {
        id: name,
        question: question.replace('{{name}}', BUILT_IN_SKILL_TITLES[name]),
        description,
        selection: 'single',
        options: [
          { id: 'enable', label: accept },
          { id: 'continue', label: decline },
        ],
      },
    ],
  };
}
