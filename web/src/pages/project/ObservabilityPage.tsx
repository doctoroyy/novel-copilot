import { useProject } from '@/contexts/ProjectContext';
import { ObservabilityView } from '@/components/views/ObservabilityView';

export default function ObservabilityPage() {
  const { selectedProject } = useProject();
  return <ObservabilityView projectId={selectedProject?.id} />;
}
