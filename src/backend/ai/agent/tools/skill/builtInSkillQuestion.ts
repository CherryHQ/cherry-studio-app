import {
  BUILT_IN_HTML_SKILL_NAME,
  BUILT_IN_MINIAPP_SKILL_NAME,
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
    miniApp: string,
    accept: string,
    decline: string,
  ]
> = {
  'zh-CN': [
    '为当前智能体启用 {{name}}？',
    '这是 Cherry Studio 的内置技能，可帮助制作可编辑的演示文稿、文档和表格。启用后会立即用于本次任务，之后仅为当前智能体保留。',
    '这是 Cherry Studio 的内置技能，可帮助制作独立的 HTML 网页文件。启用后会立即用于本次任务，之后仅为当前智能体保留。',
    '这是 Cherry Studio 的内置技能，可帮助设计并打包可安装、可固定到底部栏并支持自定义 SVG 图标与本地存储的小程序（.miniapp）。启用后会立即用于本次任务，之后仅为当前智能体保留。',
    '启用并使用',
    '不用，不再询问',
  ],
  'zh-TW': [
    '要為目前的智能體啟用 {{name}} 嗎？',
    '這項 Cherry Studio 內建技能可協助製作可編輯的簡報、文件和試算表。啟用後會立即用於本次任務，之後只為目前的智能體保留。',
    '這項 Cherry Studio 內建技能可協助製作獨立的 HTML 網頁檔案。啟用後會立即用於本次任務，之後只為目前的智能體保留。',
    '這項 Cherry Studio 內建技能可協助設計並打包可安裝、可固定到底部欄並支援自訂 SVG 圖示與本機儲存的小程式（.miniapp）。啟用後會立即用於本次任務，之後只為目前的智能體保留。',
    '啟用並使用',
    '不用，不再詢問',
  ],
  'en-US': [
    'Enable {{name}} for this agent?',
    'This built-in skill helps create editable presentations, documents and spreadsheets. It will be used now and stay enabled for this agent only.',
    'This built-in skill helps create standalone HTML pages. It will be used now and stay enabled for this agent only.',
    'This built-in skill helps design and package installable MiniApps (.miniapp) with custom SVG icons, persistent storage, and bottom-dock pinning. It will be used now and stay enabled for this agent only.',
    'Enable and use',
    'No, don’t ask again',
  ],
  'de-DE': [
    '{{name}} für diesen Agenten aktivieren?',
    'Dieser integrierte Skill hilft beim Erstellen bearbeitbarer Präsentationen, Dokumente und Tabellen. Er wird jetzt genutzt und bleibt nur für diesen Agenten aktiv.',
    'Dieser integrierte Skill hilft beim Erstellen eigenständiger HTML-Seiten. Er wird jetzt genutzt und bleibt nur für diesen Agenten aktiv.',
    'Dieser integrierte Skill hilft beim Entwerfen und Paketieren installierbarer MiniApps (.miniapp) mit eigenen SVG-Symbolen, dauerhaftem Speicher und Anheftung in der unteren Leiste. Er wird jetzt genutzt und bleibt nur für diesen Agenten aktiv.',
    'Aktivieren und nutzen',
    'Nein, nicht erneut fragen',
  ],
  'ja-JP': [
    'このエージェントで {{name}} を有効にしますか？',
    '編集可能なスライド、文書、表計算ファイルを作成する組み込みスキルです。今回の作業ですぐに使用し、以降もこのエージェントだけで有効になります。',
    '単独で開ける HTML ファイルを作成する組み込みスキルです。今回の作業ですぐに使用し、以降もこのエージェントだけで有効になります。',
    'カスタム SVG アイコン・ローカル保存・下部ドック固定に対応したインストール可能なミニアプリ（.miniapp）を設計・パッケージする組み込みスキルです。今回の作業ですぐに使用し、以降もこのエージェントだけで有効になります。',
    '有効にして使う',
    '使わない（今後は確認しない）',
  ],
  'ru-RU': [
    'Включить {{name}} для этого агента?',
    'Встроенный навык помогает создавать редактируемые презентации, документы и таблицы. Он будет использован сейчас и останется включённым только для этого агента.',
    'Встроенный навык помогает создавать автономные HTML-страницы. Он будет использован сейчас и останется включённым только для этого агента.',
    'Встроенный навык помогает создавать и упаковывать устанавливаемые MiniApps (.miniapp) с собственными SVG-иконками, постоянным хранилищем и закреплением на нижней панели. Он будет использован сейчас и останется включённым только для этого агента.',
    'Включить и использовать',
    'Нет, больше не спрашивать',
  ],
  'el-GR': [
    'Να ενεργοποιηθεί το {{name}} για αυτόν τον πράκτορα;',
    'Η ενσωματωμένη δεξιότητα βοηθά στη δημιουργία επεξεργάσιμων παρουσιάσεων, εγγράφων και υπολογιστικών φύλλων. Θα χρησιμοποιηθεί τώρα και θα μείνει ενεργή μόνο για αυτόν τον πράκτορα.',
    'Η ενσωματωμένη δεξιότητα βοηθά στη δημιουργία αυτόνομων σελίδων HTML. Θα χρησιμοποιηθεί τώρα και θα μείνει ενεργή μόνο για αυτόν τον πράκτορα.',
    'Η ενσωματωμένη δεξιότητα βοηθά στον σχεδιασμό και τη συσκευασία εγκαταστάσιμων MiniApps (.miniapp) με προσαρμοσμένα εικονίδια SVG, μόνιμη αποθήκευση και καρφίτσωμα στην κάτω γραμμή. Θα χρησιμοποιηθεί τώρα και θα μείνει ενεργή μόνο για αυτόν τον πράκτορα.',
    'Ενεργοποίηση και χρήση',
    'Όχι, να μην ερωτηθώ ξανά',
  ],
  'es-ES': [
    '¿Activar {{name}} para este agente?',
    'Esta habilidad integrada ayuda a crear presentaciones, documentos y hojas de cálculo editables. Se usará ahora y quedará activa solo para este agente.',
    'Esta habilidad integrada ayuda a crear páginas HTML independientes. Se usará ahora y quedará activa solo para este agente.',
    'Esta habilidad integrada ayuda a diseñar y empaquetar MiniApps instalables (.miniapp) con iconos SVG personalizados, almacenamiento persistente y fijación en la barra inferior. Se usará ahora y quedará activa solo para este agente.',
    'Activar y usar',
    'No, no volver a preguntar',
  ],
  'fr-FR': [
    'Activer {{name}} pour cet agent ?',
    'Cette compétence intégrée aide à créer des présentations, des documents et des feuilles de calcul modifiables. Elle sera utilisée maintenant et restera active pour cet agent uniquement.',
    'Cette compétence intégrée aide à créer des pages HTML autonomes. Elle sera utilisée maintenant et restera active pour cet agent uniquement.',
    'Cette compétence intégrée aide à concevoir et empaqueter des MiniApps installables (.miniapp) avec icônes SVG personnalisées, stockage persistant et épinglage dans la barre inférieure. Elle sera utilisée maintenant et restera active pour cet agent uniquement.',
    'Activer et utiliser',
    'Non, ne plus demander',
  ],
  'pt-PT': [
    'Ativar o {{name}} para este agente?',
    'Esta competência integrada ajuda a criar apresentações, documentos e folhas de cálculo editáveis. Será utilizada agora e ficará ativa apenas para este agente.',
    'Esta competência integrada ajuda a criar páginas HTML autónomas. Será utilizada agora e ficará ativa apenas para este agente.',
    'Esta competência integrada ajuda a criar e empacotar MiniApps instaláveis (.miniapp) com ícones SVG personalizados, armazenamento persistente e fixação na barra inferior. Será utilizada agora e ficará ativa apenas para este agente.',
    'Ativar e utilizar',
    'Não, não voltar a perguntar',
  ],
  'ro-RO': [
    'Activați {{name}} pentru acest agent?',
    'Această funcție integrată ajută la crearea de prezentări, documente și foi de calcul editabile. Va fi folosită acum și va rămâne activă doar pentru acest agent.',
    'Această funcție integrată ajută la crearea de pagini HTML autonome. Va fi folosită acum și va rămâne activă doar pentru acest agent.',
    'Această funcție integrată ajută la proiectarea și împachetarea de MiniApps instalabile (.miniapp) cu pictograme SVG personalizate, stocare persistentă și fixare în bara de jos. Va fi folosită acum și va rămâne activă doar pentru acest agent.',
    'Activați și utilizați',
    'Nu, nu mai întreba',
  ],
  'vi-VN': [
    'Bật {{name}} cho tác nhân này?',
    'Kỹ năng tích hợp này giúp tạo bản trình chiếu, tài liệu và bảng tính có thể chỉnh sửa. Kỹ năng sẽ được dùng ngay và chỉ duy trì cho tác nhân này.',
    'Kỹ năng tích hợp này giúp tạo các trang HTML độc lập. Kỹ năng sẽ được dùng ngay và chỉ duy trì cho tác nhân này.',
    'Kỹ năng tích hợp này giúp thiết kế và đóng gói MiniApp (.miniapp) có thể cài đặt, có biểu tượng SVG tùy chỉnh, bộ nhớ lưu trữ bền vững và ghim lên thanh dưới cùng. Kỹ năng sẽ được dùng ngay và chỉ duy trì cho tác nhân này.',
    'Bật và sử dụng',
    'Không, đừng hỏi lại',
  ],
  'tr-TR': [
    'Bu ajan için {{name}} etkinleştirilsin mi?',
    'Bu yerleşik beceri, düzenlenebilir sunumlar, belgeler ve elektronik tablolar oluşturmaya yardımcı olur. Şimdi kullanılacak ve yalnızca bu ajan için etkin kalacak.',
    'Bu yerleşik beceri, bağımsız HTML sayfaları oluşturmaya yardımcı olur. Şimdi kullanılacak ve yalnızca bu ajan için etkin kalacak.',
    'Bu yerleşik beceri; özel SVG simgeler, kalıcı depolama ve alt çubuğa sabitleme destekli kurulabilir MiniApp (.miniapp) paketleri tasarlamanıza yardımcı olur. Şimdi kullanılacak ve yalnızca bu ajan için etkin kalacak.',
    'Etkinleştir ve kullan',
    'Hayır, tekrar sorma',
  ],
};

export function builtInSkillQuestion(
  language: AppLanguage,
  name: BuiltInSkillName,
): AgentUserQuestions {
  const [question, office, html, miniApp, accept, decline] = copy[language];
  const description =
    name === BUILT_IN_MINIAPP_SKILL_NAME
      ? miniApp
      : name === BUILT_IN_HTML_SKILL_NAME
        ? html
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
