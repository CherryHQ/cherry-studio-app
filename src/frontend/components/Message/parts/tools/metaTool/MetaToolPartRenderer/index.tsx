import { getToolName, type ToolPartDetailProps } from '../../toolPartState';
import { MetaToolExecPart } from '../MetaToolExecPart';
import { MetaToolInspectPart } from '../MetaToolInspectPart';
import { MetaToolInvokePart } from '../MetaToolInvokePart';
import { MetaToolSearchPart } from '../MetaToolSearchPart';
import { isMetaToolPart } from '../metaToolState';

export function MetaToolPartRenderer(detailProps: ToolPartDetailProps) {
  switch (getToolName(detailProps.part)) {
    case 'tool_search':
      return <MetaToolSearchPart {...detailProps} />;
    case 'tool_describe':
      return <MetaToolInspectPart {...detailProps} toolName="tool_describe" />;
    case 'tool_inspect':
      return <MetaToolInspectPart {...detailProps} toolName="tool_inspect" />;
    case 'tool_call':
      return <MetaToolInvokePart {...detailProps} toolName="tool_call" />;
    case 'tool_invoke':
      return <MetaToolInvokePart {...detailProps} toolName="tool_invoke" />;
    case 'tool_exec':
      return <MetaToolExecPart {...detailProps} />;
    default:
      return null;
  }
}

export { isMetaToolPart };
