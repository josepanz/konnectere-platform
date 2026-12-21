import { ResourceDetailPage } from '../_kit/detail-view';
import { __res__Client, __res__Resource } from './resource';

export default function __Res__DetailPage() {
  return <ResourceDetailPage resource={__res__Resource} client={__res__Client} />;
}
