import { ResourceFormPage } from '../_kit/form-view';
import { __res__Client, __res__Resource } from './resource';

export default function __Res__CreatePage() {
  return <ResourceFormPage resource={__res__Resource} client={__res__Client} mode="create" />;
}
