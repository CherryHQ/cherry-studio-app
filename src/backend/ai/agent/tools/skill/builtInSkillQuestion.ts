import { BUILT_IN_SKILLS, type BuiltInSkillName } from '@cherrystudio/mobile-skills';

import type { AgentUserQuestions } from '@/shared/contracts/agent';
import type { AppLanguage } from '@/shared/utils/languages';

type BuiltInSkillQuestionCopy = {
  readonly question: string;
  readonly descriptions: Readonly<Record<BuiltInSkillName, string>>;
  readonly accept: string;
  readonly decline: string;
};

const copy: Record<AppLanguage, BuiltInSkillQuestionCopy> = {
  'zh-CN': {
    question: '为当前智能体启用 {{name}}？',
    descriptions: {
      'cherry-office':
        '这是 Cherry Studio 的内置技能，可帮助制作可编辑的演示文稿、文档和表格。启用后会立即用于本次任务，之后仅为当前智能体保留。',
      'cherry-html':
        '这是 Cherry Studio 的内置技能，可帮助制作独立的 HTML 网页文件。启用后会立即用于本次任务，之后仅为当前智能体保留。',
      'cherry-avatar':
        '这是 Cherry Studio 的内置技能，可帮助创作透明底动态智能体头像并打包应用。启用后会立即用于本次任务，之后仅为当前智能体保留。',
    },
    accept: '启用并使用',
    decline: '不用，不再询问',
  },
  'zh-TW': {
    question: '要為目前的智能體啟用 {{name}} 嗎？',
    descriptions: {
      'cherry-office':
        '這項 Cherry Studio 內建技能可協助製作可編輯的簡報、文件和試算表。啟用後會立即用於本次任務，之後只為目前的智能體保留。',
      'cherry-html':
        '這項 Cherry Studio 內建技能可協助製作獨立的 HTML 網頁檔案。啟用後會立即用於本次任務，之後只為目前的智能體保留。',
      'cherry-avatar':
        '這項 Cherry Studio 內建技能可協助創作透明底動態智能體頭像並打包套用。啟用後會立即用於本次任務，之後只為目前的智能體保留。',
    },
    accept: '啟用並使用',
    decline: '不用，不再詢問',
  },
  'en-US': {
    question: 'Enable {{name}} for this agent?',
    descriptions: {
      'cherry-office':
        'This built-in skill helps create editable presentations, documents and spreadsheets. It will be used now and stay enabled for this agent only.',
      'cherry-html':
        'This built-in skill helps create standalone HTML pages. It will be used now and stay enabled for this agent only.',
      'cherry-avatar':
        'This built-in skill helps create and pack custom transparent animated agent avatars. It will be used now and stay enabled for this agent only.',
    },
    accept: 'Enable and use',
    decline: 'No, don’t ask again',
  },
  'de-DE': {
    question: '{{name}} für diesen Agenten aktivieren?',
    descriptions: {
      'cherry-office':
        'Dieser integrierte Skill hilft beim Erstellen bearbeitbarer Präsentationen, Dokumente und Tabellen. Er wird jetzt genutzt und bleibt nur für diesen Agenten aktiv.',
      'cherry-html':
        'Dieser integrierte Skill hilft beim Erstellen eigenständiger HTML-Seiten. Er wird jetzt genutzt und bleibt nur für diesen Agenten aktiv.',
      'cherry-avatar':
        'Dieser integrierte Skill hilft beim Erstellen und Packen transparenter animierter Agenten-Avatare. Er wird jetzt genutzt und bleibt nur für diesen Agenten aktiv.',
    },
    accept: 'Aktivieren und nutzen',
    decline: 'Nein, nicht erneut fragen',
  },
  'ja-JP': {
    question: 'このエージェントで {{name}} を有効にしますか？',
    descriptions: {
      'cherry-office':
        '編集可能なスライド、文書、表計算ファイルを作成する組み込みスキルです。今回の作業ですぐに使用し、以降もこのエージェントだけで有効になります。',
      'cherry-html':
        '単独で開ける HTML ファイルを作成する組み込みスキルです。今回の作業ですぐに使用し、以降もこのエージェントだけで有効になります。',
      'cherry-avatar':
        '透過背景のアニメーション付きエージェントアバターを作成・パッケージ化する組み込みスキルです。今回の作業ですぐに使用し、以降もこのエージェントだけで有効になります。',
    },
    accept: '有効にして使う',
    decline: '使わない（今後は確認しない）',
  },
  'ru-RU': {
    question: 'Включить {{name}} для этого агента?',
    descriptions: {
      'cherry-office':
        'Встроенный навык помогает создавать редактируемые презентации, документы и таблицы. Он будет использован сейчас и останется включённым только для этого агента.',
      'cherry-html':
        'Встроенный навык помогает создавать автономные HTML-страницы. Он будет использован сейчас и останется включённым только для этого агента.',
      'cherry-avatar':
        'Встроенный навык помогает создавать и упаковывать анимированные аватары агентов с прозрачным фоном. Он будет использован сейчас и останется включённым только для этого агента.',
    },
    accept: 'Включить и использовать',
    decline: 'Нет, больше не спрашивать',
  },
  'el-GR': {
    question: 'Να ενεργοποιηθεί το {{name}} για αυτόν τον πράκτορα;',
    descriptions: {
      'cherry-office':
        'Η ενσωματωμένη δεξιότητα βοηθά στη δημιουργία επεξεργάσιμων παρουσιάσεων, εγγράφων και υπολογιστικών φύλλων. Θα χρησιμοποιηθεί τώρα και θα μείνει ενεργή μόνο για αυτόν τον πράκτορα.',
      'cherry-html':
        'Η ενσωματωμένη δεξιότητα βοηθά στη δημιουργία αυτόνομων σελίδων HTML. Θα χρησιμοποιηθεί τώρα και θα μείνει ενεργή μόνο για αυτόν τον πράκτορα.',
      'cherry-avatar':
        'Η ενσωματωμένη δεξιότητα βοηθά στη δημιουργία και συσκευασία κινούμενων άβαταρ με διαφανές φόντο. Θα χρησιμοποιηθεί τώρα και θα μείνει ενεργή μόνο για αυτόν τον πράκτορα.',
    },
    accept: 'Ενεργοποίηση και χρήση',
    decline: 'Όχι, να μην ερωτηθώ ξανά',
  },
  'es-ES': {
    question: '¿Activar {{name}} para este agente?',
    descriptions: {
      'cherry-office':
        'Esta habilidad integrada ayuda a crear presentaciones, documentos y hojas de cálculo editables. Se usará ahora y quedará activa solo para este agente.',
      'cherry-html':
        'Esta habilidad integrada ayuda a crear páginas HTML independientes. Se usará ahora y quedará activa solo para este agente.',
      'cherry-avatar':
        'Esta habilidad integrada ayuda a crear y empaquetar avatares animados con fondo transparente. Se usará ahora y quedará activa solo para este agente.',
    },
    accept: 'Activar y usar',
    decline: 'No, no volver a preguntar',
  },
  'fr-FR': {
    question: 'Activer {{name}} pour cet agent ?',
    descriptions: {
      'cherry-office':
        'Cette compétence intégrée aide à créer des présentations, des documents et des feuilles de calcul modifiables. Elle sera utilisée maintenant et restera active pour cet agent uniquement.',
      'cherry-html':
        'Cette compétence intégrée aide à créer des pages HTML autonomes. Elle sera utilisée maintenant et restera active pour cet agent uniquement.',
      'cherry-avatar':
        'Cette compétence intégrée aide à créer et empaqueter des avatars animés à fond transparent. Elle sera utilisée maintenant et restera active pour cet agent uniquement.',
    },
    accept: 'Activer et utiliser',
    decline: 'Non, ne plus demander',
  },
  'pt-PT': {
    question: 'Ativar o {{name}} para este agente?',
    descriptions: {
      'cherry-office':
        'Esta competência integrada ajuda a criar apresentações, documentos e folhas de cálculo editáveis. Será utilizada agora e ficará ativa apenas para este agente.',
      'cherry-html':
        'Esta competência integrada ajuda a criar páginas HTML autónomas. Será utilizada agora e ficará ativa apenas para este agente.',
      'cherry-avatar':
        'Esta competência integrada ajuda a criar e empacotar avatares animados com fundo transparente. Será utilizada agora e ficará ativa apenas para este agente.',
    },
    accept: 'Ativar e utilizar',
    decline: 'Não, não voltar a perguntar',
  },
  'ro-RO': {
    question: 'Activați {{name}} pentru acest agent?',
    descriptions: {
      'cherry-office':
        'Această funcție integrată ajută la crearea de prezentări, documente și foi de calcul editabile. Va fi folosită acum și va rămâne activă doar pentru acest agent.',
      'cherry-html':
        'Această funcție integrată ajută la crearea de pagini HTML autonome. Va fi folosită acum și va rămâne activă doar pentru acest agent.',
      'cherry-avatar':
        'Această funcție integrată ajută la crearea și împachetarea avatarurilor animate cu fundal transparent. Va fi folosită acum și va rămâne activă doar pentru acest agent.',
    },
    accept: 'Activați și utilizați',
    decline: 'Nu, nu mai întreba',
  },
  'vi-VN': {
    question: 'Bật {{name}} cho tác nhân này?',
    descriptions: {
      'cherry-office':
        'Kỹ năng tích hợp này giúp tạo bản trình chiếu, tài liệu và bảng tính có thể chỉnh sửa. Kỹ năng sẽ được dùng ngay và chỉ duy trì cho tác nhân này.',
      'cherry-html':
        'Kỹ năng tích hợp này giúp tạo các trang HTML độc lập. Kỹ năng sẽ được dùng ngay và chỉ duy trì cho tác nhân này.',
      'cherry-avatar':
        'Kỹ năng tích hợp này giúp tạo và đóng gói avatar động nền trong suốt cho tác nhân. Kỹ năng sẽ được dùng ngay và chỉ duy trì cho tác nhân này.',
    },
    accept: 'Bật và sử dụng',
    decline: 'Không, đừng hỏi lại',
  },
  'tr-TR': {
    question: 'Bu ajan için {{name}} etkinleştirilsin mi?',
    descriptions: {
      'cherry-office':
        'Bu yerleşik beceri, düzenlenebilir sunumlar, belgeler ve elektronik tablolar oluşturmaya yardımcı olur. Şimdi kullanılacak ve yalnızca bu ajan için etkin kalacak.',
      'cherry-html':
        'Bu yerleşik beceri, bağımsız HTML sayfaları oluşturmaya yardımcı olur. Şimdi kullanılacak ve yalnızca bu ajan için etkin kalacak.',
      'cherry-avatar':
        'Bu yerleşik beceri, şeffaf arka planlı animasyonlu ajan avatarları oluşturup paketlemeye yardımcı olur. Şimdi kullanılacak ve yalnızca bu ajan için etkin kalacak.',
    },
    accept: 'Etkinleştir ve kullan',
    decline: 'Hayır, tekrar sorma',
  },
};

export function builtInSkillQuestion(
  language: AppLanguage,
  name: BuiltInSkillName,
): AgentUserQuestions {
  const localeCopy = copy[language];
  return {
    questions: [
      {
        id: name,
        question: localeCopy.question.replace('{{name}}', BUILT_IN_SKILLS[name].title),
        description: localeCopy.descriptions[name],
        selection: 'single',
        options: [
          { id: 'enable', label: localeCopy.accept },
          { id: 'continue', label: localeCopy.decline },
        ],
      },
    ],
  };
}
