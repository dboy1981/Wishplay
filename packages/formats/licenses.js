// 许可证判断，数据来自 SPDX 官方清单
import licenses from 'spdx-license-list';

const known = id => Object.hasOwn(licenses, id);

// 代码：必须是 OSI 认可的开源许可证
export const isOpenSource = id => known(id) && licenses[id].osiApproved;

// 素材：开源许可证，或允许修改的知识共享许可证（带 ND 的禁止修改，不算）
export const allowsRemix = id => isOpenSource(id) || (known(id) && /^(CC0|CC-BY(-NC)?(-SA)?)-\d/.test(id));
