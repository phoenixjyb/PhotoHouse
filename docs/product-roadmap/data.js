/* Public product records only. No runtime polling or household data. */
window.PHOTOHOUSE_ROADMAP = {
  "schema_version": 1,
  "updated_at": "2026-12-30",
  "snapshot_label": {
    "en": "30 December 2026 · Family sharing and Jude",
    "zh": "2026 年 12 月 30 日 · 家人分享与小贾"
  },
  "runtime_notice": {
    "severity": "info",
    "title": {
      "en": "Windows update for family sharing and Jude",
      "zh": "家人分享与小贾更新已部署到 Windows"
    },
    "body": {
      "en": "The 30 December release includes resumable uploads, Upload updates and Jude’s saved searches. A test photo passed review on Windows. A real iPhone transfer and spoken follow-ups still need a household trial.",
      "zh": "12 月 30 日发布了断点续传、上传动态和小贾的历史搜索功能。Windows 测试中，一张模拟照片已通过审核。仍需家人用真实 iPhone 试传并测试语音追问。"
    }
  },
  "areas": [
    {
      "id": "access",
      "title": {
        "en": "Privacy & libraries",
        "zh": "隐私与相册库"
      }
    },
    {
      "id": "intake",
      "title": {
        "en": "Import & processing",
        "zh": "导入与处理"
      }
    },
    {
      "id": "search",
      "title": {
        "en": "Search & discovery",
        "zh": "搜索与发现"
      }
    },
    {
      "id": "grouping",
      "title": {
        "en": "Photo & memory grouping",
        "zh": "照片与记忆分组"
      }
    },
    {
      "id": "stories",
      "title": {
        "en": "Stories & oral history",
        "zh": "故事与口述历史"
      }
    },
    {
      "id": "assistant",
      "title": {
        "en": "Jude & voice",
        "zh": "小贾与语音"
      }
    },
    {
      "id": "clients",
      "title": {
        "en": "Web, phone & TV",
        "zh": "网页、手机与电视"
      }
    },
    {
      "id": "performance",
      "title": {
        "en": "Rust & reliability",
        "zh": "Rust 与可靠性"
      }
    },
    {
      "id": "operations",
      "title": {
        "en": "Installation & recovery",
        "zh": "安装与恢复"
      }
    }
  ],
  "priorities": [
    {
      "id": "now",
      "title": {
        "en": "Help relatives share a memory and find it again",
        "zh": "让家人顺利分享，也能轻松找回"
      },
      "why": {
        "en": "In a local Edge test at phone width, the first gallery image appeared in 814 ms instead of 1,166 ms. Jude’s first photo took 797 ms instead of 1,057 ms. These are medians from generated data with 90 ms added to each request.",
        "zh": "在本地 Edge 模拟手机宽度时，相册首张图片的显示耗时中位数从 1,166 毫秒降至 814 毫秒，小贾首张照片从 1,057 毫秒降至 797 毫秒。测试使用模拟数据，每次请求额外增加 90 毫秒延迟。"
      },
      "done_when": {
        "en": "Aim for four of five first-time relatives to join, resume an interrupted upload and play an approved video without help. Measure the first visible photo after sign-in. Ask Jude for “Only videos”, keep the date and return to the same reply after opening a result.",
        "zh": "目标是让五位初次使用的家人中至少四位独立加入相册、续传中断的文件并播放已获批准的视频。实测登录后首张照片的显示时间。向小贾说「只看视频」，确认保留日期，打开预览后能回到原回复。"
      }
    },
    {
      "id": "next",
      "title": {
        "en": "Finish the household Search-to-story journey",
        "zh": "完成家庭搜索到故事的使用流程"
      },
      "why": {
        "en": "A local test reopened 48 ordered items in 12 chapters. The signed-in family check still needs to cover choosing a source for the final chapter.",
        "zh": "本地测试重新打开了含 12 章、48 项素材的故事，顺序正确。仍需登录家庭相册，试用最后一章的素材选择器。"
      },
      "done_when": {
        "en": "A family member can refine Search, select sources across pages and add them to Chapter 12. All ten test drafts must reopen in the chosen order with the original media and the author’s words intact.",
        "zh": "家人能逐轮细化搜索、跨页选择素材并加入第 12 章。十份测试草稿应全部按所选顺序重新打开，保留原始媒体和作者原话。"
      }
    },
    {
      "id": "later",
      "title": {
        "en": "Turn contributions into reviewable memories",
        "zh": "把家庭素材整理成可审阅的记忆"
      },
      "why": {
        "en": "Preserve original words while proposing grounded corrections, readable stories and meaningful memory groups.",
        "zh": "保留原始表达，同时提供有依据的纠错、可读的故事与有意义的记忆分组。"
      },
      "done_when": {
        "en": "Authors can compare sources and drafts, resolve uncertainty and explicitly adopt changes; optional cloud work remains opt-in.",
        "zh": "作者能对照原始素材与草稿、处理不确定信息并明确采纳修改；可选云端处理始终需要主动同意。"
      }
    }
  ],
  "features": [
    {
      "id": "privacy-library-access",
      "area": "access",
      "stage": "delivered",
      "priority": "next",
      "title": {
        "en": "Private libraries & membership",
        "zh": "私密相册库与成员权限"
      },
      "summary": {
        "en": "Library membership bounds browsing, assistant requests and contributions.",
        "zh": "相册库成员权限约束浏览、助手请求与家庭贡献。"
      },
      "implementation": [
        {
          "en": "Protected API/Web routes and owner review are implemented.",
          "zh": "已实现受保护的 API／网页入口和所有者审核。"
        },
        {
          "en": "An owner can revoke an unused registration link by entering the same phone number after returning to the library.",
          "zh": "所有者再次进入相册库后，可以输入同一手机号撤销尚未使用的注册链接。"
        }
      ],
      "gaps": [
        {
          "en": "Permission changes and revoked access still need routine household walkthroughs.",
          "zh": "权限变更与撤销访问仍需持续通过家庭使用流程确认。"
        }
      ],
      "next_step": {
        "en": "Show the active library and explain permission refusals consistently.",
        "zh": "统一展示当前相册库，并清晰解释权限拒绝。"
      },
      "delivery_note": {
        "en": "Protected access is in the October 29 delivery record.",
        "zh": "受保护访问已记录于 10 月 29 日交付。"
      },
      "acceptance_note": {
        "en": "A dated delivery is separate from current account and device acceptance.",
        "zh": "有日期的交付与当前账户、设备验收分别记录。"
      },
      "evidence": [
        {
          "kind": "windows",
          "label": {
            "en": "FEATURES.md · RELEASE_2026-10-29.md",
            "zh": "FEATURES.md · RELEASE_2026-10-29.md"
          },
          "at": "2026-10-29",
          "state": "verified"
        },
        {
          "kind": "source",
          "label": {
            "en": "Audit reconciliation · generated viewer checks",
            "zh": "审计对照记录 · 合成查看器测试"
          },
          "at": "2026-11-25",
          "state": "verified"
        },
        {
          "kind": "source",
          "label": {
            "en": "AUDIT_RECONCILIATION_2026-11-24.md",
            "zh": "AUDIT_RECONCILIATION_2026-11-24.md"
          },
          "at": "2026-11-25",
          "state": "verified"
        }
      ]
    },
    {
      "id": "upload-and-review",
      "area": "intake",
      "stage": "delivered",
      "priority": "next",
      "title": {
        "en": "Upload, approval & receipts",
        "zh": "上传、审核与回执"
      },
      "summary": {
        "en": "Import photos and videos with visible ownership and processing states.",
        "zh": "导入照片和视频，明确展示归属与处理状态。"
      },
      "implementation": [
        {
          "en": "Protected uploads, owner review and recoverable request receipts exist.",
          "zh": "已实现受保护上传、所有者审核与可恢复请求回执。"
        },
        {
          "en": "Android reviews selected file sizes, remembers an approved folder and requests metered-data consent for each transfer run.",
          "zh": "Android 会核对已选文件大小、记住所选授权文件夹，并在每次使用计费网络传输前征得同意。"
        }
      ],
      "gaps": [
        {
          "en": "Upload receipt, approval, gallery visibility and playable media are separate milestones.",
          "zh": "上传回执、审核通过、相册可见和媒体可播放是不同环节。"
        }
      ],
      "next_step": {
        "en": "Make interrupted imports and pending review easy to understand and resume.",
        "zh": "让中断导入和待审核状态易于理解、易于继续。"
      },
      "delivery_note": {
        "en": "API/Web upload delivery is recorded; the automatic intake pilot adds a later two-file path.",
        "zh": "已有 API／网页上传交付记录；后续自动导入试点补充了双文件流程。"
      },
      "acceptance_note": {
        "en": "Do not infer every phone upload or historical backlog is complete.",
        "zh": "不能据此认定所有手机上传或历史积压均已完成。"
      },
      "evidence": [
        {
          "kind": "windows",
          "label": {
            "en": "UPLOAD_PREPARATION.md · PHONE_IMPORT_STATUS.md",
            "zh": "UPLOAD_PREPARATION.md · PHONE_IMPORT_STATUS.md"
          },
          "at": "2026-10-29",
          "state": "verified"
        },
        {
          "kind": "source",
          "label": {
            "en": "ANDROID_UPLOAD_RECOVERY.md",
            "zh": "ANDROID_UPLOAD_RECOVERY.md"
          },
          "at": "2026-11-25",
          "state": "verified"
        }
      ]
    },
    {
      "id": "family-contributions",
      "area": "intake",
      "stage": "delivered",
      "priority": "now",
      "title": {
        "en": "Invite relatives to share photos, videos and stories",
        "zh": "邀请亲友分享照片、视频和故事"
      },
      "summary": {
        "en": "A relative joins one library, sends a batch from their phone and adds a memory. A contributor can turn approved uploads into a story.",
        "zh": "亲友受邀加入指定相册库，用手机批量上传并留言。协作者还可以把审核通过的照片和视频编成故事。"
      },
      "implementation": [
        {
          "en": "The owner chooses Viewer or Contributor and sends a private link. It works once and expires after 24 hours.",
          "zh": "相册主人选择浏览者或协作者后，私发一次性邀请链接。链接 24 小时内有效。"
        },
        {
          "en": "Choose up to 100 items. Each photo can be up to 25 MiB, including supported HEIC stills. MOV and MP4 videos can resume up to 16 GiB each.",
          "zh": "每批最多 100 项。单张照片不超过 25 MiB，支持符合要求的 HEIC 静态照片。MOV 和 MP4 视频每个最多 16 GiB，可断点续传。"
        },
        {
          "en": "Open the Upload centre in My uploads to see how many of your files still need to finish, await review or have been approved in this library. The remaining size reflects what the server received. To resume, reselect the same file in the same browser.",
          "zh": "打开「我的上传」里的「上传中心」，查看自己在当前相册库中未完成、待审核和已通过的文件数。剩余大小按服务器实际收到的数据计算。中断后，请在原浏览器中重新选择同一文件续传。"
        },
        {
          "en": "The gallery bell shows your recent approvals in this library. A new dot appears when the photo or video is ready to open, even if you read the approval earlier. Read marks stay in this browser.",
          "zh": "点相册上方的铃铛打开「上传动态」，查看自己在当前相册库最近通过审核的上传。即使审核通知已读，照片可查看或视频可播放时也会再次出现未读圆点。已读标记仅保存在此浏览器中。"
        },
        {
          "en": "In the local version, choose “Preview now” after approval. You can close the gallery while the larger preview is prepared. Look for “Photo ready to view” in Upload updates.",
          "zh": "在本地测试版中，照片通过审核后，点「立即预览」就能先看。关掉相册也不影响后台处理。较大的预览图生成后，「上传动态」会显示「照片已可查看」。"
        },
        {
          "en": "In local testing, Upload updates tells you when video preparation has stopped. The original is saved. With playback preparation enabled, an authorized owner can find the video number and upload date in Upload review. Choose “Check playback again” to see the latest status without restarting the job.",
          "zh": "在本地测试版中，如果视频播放准备已停止，「上传动态」会提示你。原视频已保存。启用播放准备功能后，有审核权限的相册主人可在「上传审核」中核对视频编号和上传时间。「重新检查播放状态」只会更新状态，不会重新处理视频。"
        },
        {
          "en": "When video processing is configured, an authorized owner can request a silent video preview of up to 4 seconds. Press Play to watch. The original stays private and approval is a separate choice.",
          "zh": "配置视频处理工具后，有审核权限的相册主人可以点「预览视频」，再点播放，观看最长 4 秒的无声片段。原视频仍然保密，是否批准由相册主人另行决定。"
        },
        {
          "en": "Owners can read Family notes and approve each upload. Contributors can choose up to 48 approved items across pages. A photo and video kept their order after saving and reopening a story locally.",
          "zh": "相册主人可查看家庭留言并逐条审核。协作者可跨页选取最多 48 项已通过审核的内容。本地测试中，保存故事后再次打开，照片和视频的顺序保持不变。"
        },
        {
          "en": "Ask Jude “Did my uploads get through?” to see your own counts in this library. Open My uploads to check each file. An approved video may still be processing.",
          "zh": "问小贾「我的上传怎么样了？」就能看到自己在当前相册库的上传统计。打开「我的上传」可逐项查看。视频通过审核后，可能还要等一会儿才能播放。"
        }
      ],
      "gaps": [
        {
          "en": "On Windows, test background previews for manually approved photos alongside automatic imports. Check that both queues keep moving and that each photo appears once.",
          "zh": "还需在 Windows 上同时测试手动审核通过的照片和自动导入的照片，确认两类照片都能持续生成缩略图，每张只出现一次。"
        },
        {
          "en": "A real iPhone transfer over a changing connection and playback of the approved video still need a household test.",
          "zh": "还需用家里的 iPhone 在切换网络时试传，并在视频审核通过后确认能正常播放。"
        }
      ],
      "next_step": {
        "en": "Invite a relative with an iPhone. Interrupt a video upload, resume it and check for one receipt. Approve each item, then reopen the story from a second account.",
        "zh": "邀请一位使用 iPhone 的家人，中断视频上传再续传，确认只有一份回执。逐项审核后，用另一账号打开保存的故事。"
      },
      "delivery_note": {
        "en": "Windows includes invitations and upload recovery from PRs #167–172, the upload centre from #173 and Upload updates from #174. “Preview now” and background previews for manually approved photos are in local review.",
        "zh": "Windows 版本已包含 PR #167–172 的邀请与上传恢复、#173 的上传中心和 #174 的上传动态。「立即预览」和手动审核后的后台缩略图生成功能仍在本地评审中。"
      },
      "acceptance_note": {
        "en": "A real iPhone trial is pending. This release did not enable automatic video preparation. Check approval and playback separately.",
        "zh": "仍需用真实 iPhone 试用。本次发布未启用视频自动转码，收到上传回执后还要分别确认审核结果和播放状态。"
      },
      "evidence": [
        {
          "kind": "source",
          "label": {
            "en": "FAMILY_CONTRIBUTIONS.md",
            "zh": "FAMILY_CONTRIBUTIONS.md"
          },
          "at": "2026-12-24",
          "state": "verified"
        },
        {
          "kind": "local",
          "label": {
            "en": "Chromium and WebKit · generated HEIC and MP4",
            "zh": "Chromium 和 WebKit · 测试用 HEIC 照片和 MP4 视频"
          },
          "at": "2026-12-24",
          "state": "verified"
        },
        {
          "kind": "local",
          "label": {
            "en": "Chromium and WebKit · Stop batch can cancel a confirmed upload after the start reply is lost. Opening an approved receipt kept two queued files. WebKit resumed a generated 129 MiB video with a single receipt.",
            "zh": "Chromium 与 WebKit · 上传开始时若响应丢失，点「停止本批上传」可取消已核实的上传。打开已通过审核的回执后，队列中的两个文件仍能继续。WebKit 续传了 129 MiB 的测试视频，只生成一份回执。"
          },
          "at": "2026-12-29",
          "state": "verified"
        },
        {
          "kind": "local",
          "label": {
            "en": "Edge and WebKit on Mac · Jude showed two files waiting for review, then two approved. From My uploads, a contributor saved and reopened a story with the test video and photo in the chosen order.",
            "zh": "Mac 上的 Edge 与 WebKit · 小贾先显示 2 项待审核，审核后显示 2 项已通过。协作者从「我的上传」选取测试视频和照片，保存并重新打开故事后，顺序与选择一致。"
          },
          "at": "2026-12-29",
          "state": "verified"
        },
        {
          "kind": "windows",
          "label": {
            "en": "PR #174 · A generated HEIC upload resumed once, stayed private until approval and opened upright. Windows served the release over HTTPS.",
            "zh": "PR #174 · 测试用 HEIC 照片续传成功，批准前保持私密，打开后方向正确。Windows 已通过 HTTPS 提供该版本。"
          },
          "at": "2026-12-30",
          "state": "verified"
        },
        {
          "kind": "local",
          "label": {
            "en": "Edge and WebKit on Mac · A 512-pixel preview opened by touch and keyboard. The later ready notice opened the 720-pixel thumbnail.",
            "zh": "Mac 上的 Edge 与 WebKit · 通过触摸和键盘打开 512 像素预览，就绪提醒出现后打开了 720 像素缩略图。"
          },
          "at": "2026-12-30",
          "state": "verified"
        },
        {
          "kind": "local",
          "label": {
            "en": "Mac · A generated HEIC upload went from “Photo approved” to “Photo ready to view”. Both preview sizes opened. A repeat run created no duplicates.",
            "zh": "Mac · 测试用 HEIC 照片的状态从「照片已通过审核」变为「照片已可查看」。两种尺寸的预览都能打开，再次运行没有产生重复项。"
          },
          "at": "2026-12-30",
          "state": "verified"
        }
      ]
    },
    {
      "id": "automatic-intake",
      "area": "intake",
      "stage": "delivered",
      "priority": "next",
      "title": {
        "en": "Automatic Family importing",
        "zh": "家庭自动导入"
      },
      "summary": {
        "en": "A watched Family drop imports eligible media without duplicate retries.",
        "zh": "家庭投递目录可自动导入符合条件的媒体，重试不应产生重复项。"
      },
      "implementation": [
        {
          "en": "Photo/video pilot, gallery readback and duplicate-free retry preceded recurrence.",
          "zh": "先完成照片／视频试点、相册回读与无重复重试，再启用定时导入。"
        },
        {
          "en": "The Family importer checks every three minutes. A separate CPU task checks every minute and prepares up to one authorized JPEG or PNG per run.",
          "zh": "家庭导入每三分钟检查一次。独立 CPU 任务每分钟检查，每次最多为一张已授权的 JPEG 或 PNG 照片生成预览。"
        }
      ],
      "gaps": [
        {
          "en": "Long-running failures and rejected files need a clear owner-facing recovery view.",
          "zh": "长期运行中的失败与被拒文件仍需要清晰的所有者恢复界面。"
        }
      ],
      "next_step": {
        "en": "Expose recent import outcomes and actionable refusal reasons without copying media.",
        "zh": "展示近期导入结果与可操作的拒绝原因，不重复复制媒体。"
      },
      "delivery_note": {
        "en": "The Windows cadence change resolved login rate limiting. The separate thumbnail task prepared the gallery and larger previews for a newly imported synthetic photo.",
        "zh": "Windows 调整导入间隔后解决了登录限流。独立缩略图任务为新导入的合成测试照片生成了相册缩略图和较大预览。"
      },
      "acceptance_note": {
        "en": "The scheduled test imported one Family asset and produced two valid JPEGs. A separate retry check confirmed duplicate prevention. Signed-in Edge page timing is still open.",
        "zh": "计划任务测试导入了一项家庭素材并生成两种有效 JPEG。独立重试验证确认未产生重复项。已登录 Edge 的页面加载耗时仍待测量。"
      },
      "evidence": [
        {
          "kind": "family",
          "label": {
            "en": "Family intake delivery and owner confirmation",
            "zh": "家庭导入交付与所有者确认"
          },
          "at": "2026-11-22",
          "state": "verified"
        },
        {
          "kind": "windows",
          "label": {
            "en": "Successful scheduled run after an HTTP 503",
            "zh": "HTTP 503 后定时导入运行成功"
          },
          "at": "2026-11-25",
          "state": "verified"
        },
        {
          "at": "2026-11-28",
          "label": {
            "en": "Windows scheduled intake and automatic photo thumbnail verified",
            "zh": "Windows 计划导入与自动照片缩略图验证通过"
          }
        }
      ]
    },
    {
      "id": "caption-processing",
      "area": "intake",
      "stage": "in_progress",
      "priority": "next",
      "title": {
        "en": "Captions & processing backlog",
        "zh": "描述生成与处理积压"
      },
      "summary": {
        "en": "Local processing enriches approved media while preserving original failures.",
        "zh": "本地处理为已审核媒体补充描述，同时保留原始失败记录。"
      },
      "implementation": [
        {
          "en": "Caption workers and legacy batch recovery paths are implemented.",
          "zh": "已实现描述处理工作进程与旧批次恢复流程。"
        }
      ],
      "gaps": [
        {
          "en": "No blanket completion claim exists for all old batches or media.",
          "zh": "尚不能宣称所有旧批次或媒体均处理完成。"
        }
      ],
      "next_step": {
        "en": "Surface per-batch progress, resume unfinished items and verify usable output.",
        "zh": "展示分批进度，只继续未完成项，并确认输出可用。"
      },
      "delivery_note": {
        "en": "Earlier Windows batch fixes are separate from whole-library completion.",
        "zh": "此前 Windows 批次修复不等于全库完成。"
      },
      "acceptance_note": {
        "en": "Processing success, factual quality and media playback require separate evidence.",
        "zh": "处理成功、事实质量和媒体播放需分别确认。"
      },
      "evidence": [
        {
          "kind": "source",
          "label": {
            "en": "FEATURES.md · PROJECT_STATUS.md",
            "zh": "FEATURES.md · PROJECT_STATUS.md"
          },
          "at": "2026-11-24",
          "state": "partial"
        }
      ]
    },
    {
      "id": "protected-media-browsing",
      "area": "clients",
      "stage": "delivered",
      "priority": "next",
      "title": {
        "en": "Protected gallery & playback",
        "zh": "受保护相册与播放"
      },
      "summary": {
        "en": "Browse authorized photos and videos through Web and client surfaces.",
        "zh": "通过网页和客户端浏览有权访问的照片与视频。"
      },
      "implementation": [
        {
          "en": "Gallery, detail and protected playback routes are implemented.",
          "zh": "已实现相册、详情和受保护播放入口。"
        },
        {
          "en": "In local tests, visible photos start loading before the filter lists. Descriptions load on demand. Prepared videos can start two access checks together.",
          "zh": "本地版本优先加载可见照片，再按需读取筛选列表和内容说明。播放已准备好的视频时，可同时发起两项权限检查。"
        },
        {
          "en": "Open “On this day” to see photos and videos with the same recorded capture date in earlier years. The enlarged viewer keeps its Close button reachable.",
          "zh": "网页首页可按需打开「往年今日」，浏览往年这一天拍摄的照片和视频。放大后的浏览窗口仍可关闭。"
        },
        {
          "en": "New Family JPEG and PNG imports have a scheduled photo thumbnail path.",
          "zh": "新导入家庭库的 JPEG 和 PNG 照片通过计划任务生成缩略图。"
        }
      ],
      "gaps": [
        {
          "en": "Installed phone/TV versions and real device playback need their own acceptance.",
          "zh": "已安装手机／电视版本及真实设备播放仍需单独验收。"
        },
        {
          "en": "Measure first visible thumbnail and gallery readiness on signed-in Edge and verify fullscreen and playback on household devices.",
          "zh": "在已登录 Edge 测量首张可见缩略图与相册就绪耗时，并在家庭设备上验证全屏和播放。"
        }
      ],
      "next_step": {
        "en": "Record cold and warm gallery loads over the same connection, then check touch navigation and prepared video on a phone or tablet.",
        "zh": "在相同网络条件下记录相册冷启动和热加载，并在手机或平板上检查触控导航及已准备视频。"
      },
      "delivery_note": {
        "en": "Fullscreen browsing and the updated mobile reader controls are on Windows. The latest gallery speed measurements are from a local Edge comparison.",
        "zh": "Windows 已上线全屏浏览和更新后的移动端阅读控件。最新的相册速度数据来自本地 Edge 对照测试。"
      },
      "acceptance_note": {
        "en": "No physical device result is inferred from an API check.",
        "zh": "API 检查不能替代物理设备结果。"
      },
      "evidence": [
        {
          "kind": "windows",
          "label": {
            "en": "FEATURES.md · RELEASE_2026-10-29.md",
            "zh": "FEATURES.md · RELEASE_2026-10-29.md"
          },
          "at": "2026-10-29",
          "state": "verified"
        },
        {
          "at": "2026-11-28",
          "label": {
            "en": "Isolated Windows gallery fixture verified identical thumbnails with pre-generation",
            "zh": "Windows 隔离相册样例验证预生成前后的缩略图一致"
          }
        },
        {
          "kind": "windows",
          "label": {
            "en": "PR #160 · Windows Web reader controls",
            "zh": "PR #160 · Windows 网页阅读控件"
          },
          "at": "2026-12-12",
          "state": "verified"
        },
        {
          "kind": "local",
          "label": {
            "en": "Local Edge · nine paired sessions at 390 px per delay setting",
            "zh": "本地 Edge · 390 像素宽度下，每种延迟各做九组配对测试"
          },
          "at": "2026-12-13",
          "state": "verified"
        }
      ]
    },
    {
      "id": "literal-search",
      "area": "search",
      "stage": "delivered",
      "priority": "next",
      "title": {
        "en": "Structured photo Search",
        "zh": "结构化照片搜索"
      },
      "summary": {
        "en": "Find authorized media by supported people, dates, places, type and indexed text.",
        "zh": "按支持的人物、日期、地点、类型和已索引文字查找有权访问的媒体。"
      },
      "implementation": [
        {
          "en": "Search API, Web results and bounded filter translation are implemented.",
          "zh": "已实现搜索 API、网页结果和有边界的条件转换。"
        },
        {
          "en": "The local Web client can prepare an exact date range or clear the current media type or text condition. You review and send each change.",
          "zh": "本地网页可拟定具体日期范围，或清除当前媒体类型及文字条件。由用户检查并发送每次修改。"
        },
        {
          "en": "When reviewed metadata fits the row limit and supplementary captions or notes exceed it, structured filters still work. Search asks for clarification when the request needs the unavailable text.",
          "zh": "当已核对的元数据符合行数上限，而补充说明或照片留言超出上限时，结构化筛选仍可使用。如果查询需要当前不可用的文字，搜索会请用户澄清。"
        }
      ],
      "gaps": [
        {
          "en": "Natural date expressions and unsupported conditions need clearer clarification.",
          "zh": "自然日期表达与不支持的条件需要更清楚的澄清。"
        }
      ],
      "next_step": {
        "en": "Show applied conditions, ask one useful clarification and preserve earlier constraints.",
        "zh": "展示已生效条件，提出有用的澄清问题，并保留前文约束。"
      },
      "delivery_note": {
        "en": "The 25 November Windows release includes the structured Search row-limit fix.",
        "zh": "11 月 25 日的 Windows 发布已包含结构化搜索的行数上限修复。"
      },
      "acceptance_note": {
        "en": "The fix passed a generated 100,000-asset scenario and a live Windows date search with two follow-ups. Representative family relevance still needs review.",
        "zh": "修复通过了 10 万项合成素材场景，以及 Windows 上真实日期搜索和两轮追问的验证。代表性家庭查询的相关性仍需评价。"
      },
      "evidence": [
        {
          "kind": "windows",
          "label": {
            "en": "FEATURES.md · SEARCH_FUNCTIONAL_ACCEPTANCE.md",
            "zh": "FEATURES.md · SEARCH_FUNCTIONAL_ACCEPTANCE.md"
          },
          "at": "2026-11-23",
          "state": "verified"
        },
        {
          "kind": "windows",
          "label": {
            "en": "Live date and media filters across follow-ups",
            "zh": "真实搜索验证跨轮次保留日期和媒体类型"
          },
          "at": "2026-11-25",
          "state": "verified"
        },
        {
          "kind": "local",
          "label": {
            "en": "Generated Web check · exact dates and filter removal",
            "zh": "合成网页测试 · 具体日期和清除筛选"
          },
          "at": "2026-11-26",
          "state": "verified"
        }
      ]
    },
    {
      "id": "semantic-search",
      "area": "search",
      "stage": "in_progress",
      "priority": "next",
      "title": {
        "en": "Semantic discovery",
        "zh": "语义发现"
      },
      "summary": {
        "en": "Use local embeddings to complement exact filters and indexed text.",
        "zh": "用本地向量能力补充精确条件和已索引文字搜索。"
      },
      "implementation": [
        {
          "en": "Semantic source, scoped indexes and qualified Rust vector components exist.",
          "zh": "已有语义搜索源码、范围明确的索引与已验证 Rust 向量组件。"
        },
        {
          "en": "The quality scorecard marks an empty page as inconclusive when some items within the active filters have no semantic index.",
          "zh": "当当前筛选范围内仍有未建立语义索引的项目时，质量评分卡会将空结果标记为尚不能确认。"
        },
        {
          "en": "The evaluation compares complete conversations as well as individual turns. A good final answer cannot hide a missed filter earlier in the search.",
          "zh": "评估同时检查单轮结果和整段对话。即使最终答对，也会记录中途遗漏的筛选条件。"
        }
      ],
      "gaps": [
        {
          "en": "Coverage, relevance and enabled runtime configuration must be recorded per library.",
          "zh": "索引覆盖、相关性和已启用运行配置需按相册库记录。"
        }
      ],
      "next_step": {
        "en": "Compare relevant results, missing items and time to first preview on the same authorized questions before changing any model.",
        "zh": "更换模型前，使用同一组获准查询，对比结果相关性、漏检和首张预览耗时。"
      },
      "delivery_note": {
        "en": "WeMM Omni-3B completed two isolated Windows trials on generated examples. Production Search still uses its existing models.",
        "zh": "WeMM Omni-3B 在 Windows 上使用模拟样例完成了两次隔离测试。线上搜索仍使用原有模型。"
      },
      "acceptance_note": {
        "en": "Synthetic speed and quality fixtures do not establish household usefulness.",
        "zh": "合成性能与质量样例不能代表家庭使用价值。"
      },
      "evidence": [
        {
          "kind": "source",
          "label": {
            "en": "SEMANTIC_SEARCH_PILOT.md · SEARCH_FUNCTIONAL_ACCEPTANCE.md",
            "zh": "SEMANTIC_SEARCH_PILOT.md · SEARCH_FUNCTIONAL_ACCEPTANCE.md"
          },
          "at": "2026-11-24",
          "state": "partial"
        },
        {
          "kind": "source",
          "label": {
            "en": "SEARCH_QUALITY_SCORECARD.md",
            "zh": "SEARCH_QUALITY_SCORECARD.md"
          },
          "at": "2026-11-25",
          "state": "verified"
        },
        {
          "kind": "windows",
          "label": {
            "en": "WeMM Omni-3B · generated text, image and video only",
            "zh": "WeMM Omni-3B · 仅使用生成的文字、图片与视频"
          },
          "at": "2026-12-12",
          "state": "verified"
        },
        {
          "kind": "local",
          "label": {
            "en": "Search quality scorecard · whole conversations and follow-up latency",
            "zh": "搜索质量评分表 · 完整对话及追问耗时"
          },
          "at": "2026-12-13",
          "state": "verified"
        }
      ]
    },
    {
      "id": "scoped-external-search",
      "area": "search",
      "stage": "in_progress",
      "priority": "later",
      "title": {
        "en": "Permission-aware external search",
        "zh": "具备权限约束的外部搜索"
      },
      "summary": {
        "en": "Give approved clients a limited read-only view of one library.",
        "zh": "让获授权的客户端在单个相册库内获得有限的只读结果。"
      },
      "implementation": [
        {
          "en": "An internal reader enforces library scope, expiry, revocation and bounded metadata.",
          "zh": "内部读取接口已约束相册库范围、到期、撤销与元数据数量。"
        }
      ],
      "gaps": [
        {
          "en": "External transport, scoped credential issuance and client integration remain open.",
          "zh": "外部传输、范围限定的凭证签发及客户端接入仍待完成。"
        }
      ],
      "next_step": {
        "en": "Define a revocable grant for one explicitly selected library.",
        "zh": "定义仅用于一个明确选定相册库的可撤销授权。"
      },
      "delivery_note": {
        "en": "The internal reader passed generated source checks.",
        "zh": "内部读取接口已通过合成数据源码检查。"
      },
      "acceptance_note": {
        "en": "Verify revocation and isolation before connecting any external client.",
        "zh": "接入外部客户端前，须验证授权撤销与相册库隔离。"
      },
      "evidence": [
        {
          "kind": "source",
          "label": {
            "en": "EXTERNAL_SEARCH_INTERFACE.md",
            "zh": "EXTERNAL_SEARCH_INTERFACE.md"
          },
          "at": "2026-11-25",
          "state": "verified"
        }
      ]
    },
    {
      "id": "assistant-search",
      "area": "assistant",
      "stage": "delivered",
      "priority": "now",
      "title": {
        "en": "Jude: find & explain",
        "zh": "小贾：查找与解释"
      },
      "summary": {
        "en": "A private assistant translates a request into a bounded, authorized action.",
        "zh": "私密助手将请求转换为范围明确、符合权限的操作。"
      },
      "implementation": [
        {
          "en": "Search replies show a scrollable strip of up to 20 thumbnails per page. Tap a thumbnail to open it. Chinese and English voice commands can refer to the result numbers shown on the current page.",
          "zh": "搜索回复下方显示可横向滚动的缩略图，每页最多 20 张。点击缩略图即可打开，也可以用中英文语音指令按当前页显示的编号打开结果。"
        },
        {
          "en": "In the local version, “How many?” counts all matching photos and videos. Check the date and media type beside the thumbnails and jump to the full filter list.",
          "zh": "在本地版本中，问「一共有多少？」可以统计全部匹配的照片和视频。缩略图旁显示日期和媒体类型，点一下就能查看完整筛选条件。"
        }
      ],
      "gaps": [
        {
          "en": "The new count and filter shortcuts still need a signed-in test on Windows. Jude must explain which conditions it could not apply.",
          "zh": "新的计数和筛选快捷操作仍需在 Windows 登录后验证。无法处理的条件必须明确提示。"
        }
      ],
      "next_step": {
        "en": "Run a real microphone follow-up, then open a later-page item by number and confirm that its preview belongs to the matching reply.",
        "zh": "用真实麦克风进行追问，再用编号打开后续页的一项，确认预览对应正确的回复。"
      },
      "delivery_note": {
        "en": "The paged thumbnail controls are served on Windows. A signed-in September search returned 186 results, with 20 thumbnails on the first page. Generated browser tests cover numbered opens on later pages.",
        "zh": "Windows 已提供分页缩略图控件。一次已登录的九月搜索返回 186 项，第一页显示 20 个缩略图。生成数据的浏览器测试覆盖用编号打开后续页结果。"
      },
      "acceptance_note": {
        "en": "Later-page voice selection still needs a live microphone check on a household device.",
        "zh": "后续页面的语音点选仍需在家庭设备上使用麦克风实测。"
      },
      "evidence": [
        {
          "kind": "windows",
          "label": {
            "en": "RELEASE_2026-10-29.md · assistant contracts",
            "zh": "RELEASE_2026-10-29.md · 助手契约"
          },
          "at": "2026-10-29",
          "state": "verified"
        },
        {
          "at": "2026-11-28",
          "label": {
            "en": "Windows Web overlay serves paged Jude results",
            "zh": "Windows 网页覆盖更新已提供小贾分页结果"
          }
        },
        {
          "kind": "local",
          "label": {
            "en": "Generated search · counts across pages and filter shortcuts",
            "zh": "模拟搜索 · 跨页统计和筛选快捷操作"
          },
          "at": "2026-12-13",
          "state": "verified"
        }
      ]
    },
    {
      "id": "assistant-followups",
      "area": "assistant",
      "stage": "in_progress",
      "priority": "next",
      "title": {
        "en": "Conversational Search refinement",
        "zh": "多轮对话细化搜索"
      },
      "summary": {
        "en": "Ask about a specific photo, narrow the date or change one search condition at a time.",
        "zh": "可以围绕某张照片继续提问、缩小日期范围，或只改一项查找条件。"
      },
      "implementation": [
        {
          "en": "In local tests, ask “Why result 2?”, then “When was it taken?” and “Any videos from that day?” Jude uses the recorded date and keeps the other filters. A new search clears the reference.",
          "zh": "在本地测试中，先问「为什么是第 2 项？」，再问「这张是哪天拍的？」「那天还有视频吗？」小贾会按记录的拍摄日期查找，并保留其他条件。重新搜索后，要再次指定照片。"
        },
        {
          "en": "If Jude asks what “my photos” means, answer with a registered name or “the whole library”. You can also correct one selected person or place without repeating the date.",
          "zh": "如果小贾追问「我的照片」指什么，可以回答已登记的姓名或「整个相册库」。更正已选的人物或地点时，不用重复日期。"
        },
        {
          "en": "Generated English, Chinese and mixed-language turns retain reviewed people while changing the month or media. The Web assistant can prepare Any date or Any person for review and Send.",
          "zh": "合成的中英文及混合语言流程可更改月份或媒体类型，同时保留已核对的人物条件。网页助手可填入「不限日期」或「不限人物」，供用户确认后发送。"
        },
        {
          "en": "Why this match? prepares a question about a visible result. The reply cites the available evidence and keeps the current filters and results.",
          "zh": "「为什么匹配？」可为当前可见结果准备提问。回复会说明已有的匹配依据，并保留现有筛选条件和结果。"
        },
        {
          "en": "Ask for the same month, day or date range in a different year while keeping the other search filters. An invalid date such as February 29 in a non-leap year prompts for a new range.",
          "zh": "可沿用相同月份、某一天或日期范围切换年份，并保留其余搜索条件。若遇到平年的 2 月 29 日等无效日期，会提示重新指定日期范围。"
        },
        {
          "en": "Jude understands requests like “Can we narrow it to videos from October?” A day such as “February 29” keeps the selected year if clear. When a range spans years, Jude asks which year to use.",
          "zh": "小贾可以理解「小贾，麻烦只看十月的视频」。说「2 月 29 日」时，如果已明确年份，就沿用该年份。范围跨年时，小贾会先确认年份。"
        },
        {
          "en": "The local version understands “the following month” across New Year. “The same month the previous year” uses your selected year. “Same month last year” uses today’s calendar year as the reference.",
          "zh": "本地版本理解跨年的「下一个月」。「上一年的同月」按当前所选年份往前推一年，「去年同月」按今天所在的年份往前推一年。"
        },
        {
          "en": "In local tests, ask “What about the day before?” and then “Only videos that day” to keep the same people and change the date and media type. Jude asks which day to use if the search spans several days.",
          "zh": "本地测试中，先问「前一天呢」，再说「只看当天的视频」，小贾会保留人物条件，依次调整日期和素材类型。范围有多天时，小贾会先问你指的是哪一天。"
        },
        {
          "en": "In the local version, ask “Go back two searches” or “Go back to the first search”. Jude looks back up to 20 turns in this conversation. Asking for a count does not add a search step.",
          "zh": "本地版本中，可以说「回到上上次搜索」或「回到最初的搜索」。小贾会回看本次对话最近 20 轮，询问数量不算一次新搜索。"
        },
        {
          "en": "With Keep picks across searches on, you can reload the same tab while Jude waits for a month. After you answer, Jude checks access again and restores your picks in order. You can retry a busy page without resending the search.",
          "zh": "开启「跨搜索保留选择」后，小贾追问月份时也可以刷新同一标签页。回答后，小贾会重新核对权限并按原顺序恢复选择。页面暂时繁忙时可以重试，不用重新搜索。"
        },
        {
          "en": "Try “Which video is the longest?”, “How many?” and “那最短的呢？” in one chat. Jude can suggest adding up the watch time. Tap a suggestion to edit it before sending.",
          "zh": "试试在同一段对话中问「哪段视频最长？」「有几段视频？」「Which one’s the shortest?」。小贾可以接着建议统计总时长。点选建议后，可以先修改再发送。"
        },
        {
          "en": "Ask “Show me earlier videos at the same place”. Starting from January 2026, say “November”. Jude asks which year. Say “2025年” to find the same November 2025 videos as “Two months earlier”. The people and place stay selected. If nothing matches, you can go back to the last matches.",
          "zh": "问「同一个地方早一点的视频呢？」从 2026 年 1 月往前找时，先说「2025 年」，小贾会问月份。再说「November」，就能找到和「往前两个月」一样的 2025 年 11 月视频。人物和地点不变。没有匹配项时，可以回到上次有结果的搜索。"
        }
      ],
      "gaps": [
        {
          "en": "Real household phrasing, ambiguous requests and exclusions still need native end-to-end evaluation.",
          "zh": "真实家庭用语、存在歧义的请求以及排除条件仍需本机端到端评估。"
        }
      ],
      "next_step": {
        "en": "On a phone, ask where a photo was taken, then ask for earlier videos there. Say the month and year in separate turns, switching languages. Check the date, people, place and clip under the final answer.",
        "zh": "在手机上问一张照片的拍摄地点，再问那里更早的视频。用中英文分两次说出月份和年份。核对日期、人物、地点和最后一条回复下方的视频。"
      },
      "delivery_note": {
        "en": "The Windows release includes the follow-up fixes from PRs #165 and #166. A household microphone test is still pending.",
        "zh": "Windows 版本已包含 PR #165 和 #166 的追问修复。仍需用家里的麦克风实际测试。"
      },
      "acceptance_note": {
        "en": "Test with real user phrasing without hardcoding a demonstration.",
        "zh": "使用真实用户表达进行验证，不硬编码演示答案。"
      },
      "evidence": [
        {
          "kind": "source",
          "label": {
            "en": "Audit reconciliation · generated Search journeys",
            "zh": "审计对照记录 · 合成搜索流程"
          },
          "at": "2026-11-25",
          "state": "partial"
        },
        {
          "kind": "windows",
          "label": {
            "en": "Live Windows date search with two follow-ups",
            "zh": "Windows 真实日期搜索与两轮追问"
          },
          "at": "2026-11-25",
          "state": "verified"
        },
        {
          "kind": "local",
          "label": {
            "en": "Generated Web check · explain a result and continue to a story",
            "zh": "合成网页测试 · 解释匹配结果并继续创建故事"
          },
          "at": "2026-11-26",
          "state": "verified"
        },
        {
          "kind": "windows",
          "label": {
            "en": "Live bilingual date corrections and media follow-up findings",
            "zh": "中英文实际日期更正与媒体追问记录"
          },
          "at": "2026-11-26",
          "state": "partial"
        },
        {
          "kind": "local",
          "label": {
            "en": "Authorized Search regression · English video follow-up keeps the corrected month",
            "zh": "授权搜索回归测试 · 英文视频追问保留已更正的月份"
          },
          "at": "2026-11-26",
          "state": "verified"
        },
        {
          "kind": "windows",
          "label": {
            "en": "PR #146 · signed-in date correction and English video follow-up",
            "zh": "PR #146 · 登录后验证日期更正与英文视频追问"
          },
          "at": "2026-11-27",
          "state": "verified"
        },
        {
          "kind": "windows",
          "label": {
            "en": "PR #159 · English and Chinese follow-up phrasing",
            "zh": "PR #159 · 中英文追问表达"
          },
          "at": "2026-12-12",
          "state": "verified"
        },
        {
          "kind": "local",
          "label": {
            "en": "Local bilingual searches · dates, counts, month changes and page filters",
            "zh": "本地双语搜索 · 日期、计数、月份切换与翻页后筛选"
          },
          "at": "2026-12-13",
          "state": "verified"
        },
        {
          "kind": "source",
          "label": {
            "en": "PR #165 · bilingual search corrections, totals and undo",
            "zh": "PR #165 · 双语搜索更正、统计与撤销"
          },
          "at": "2026-12-24",
          "state": "verified"
        },
        {
          "kind": "local",
          "label": {
            "en": "Generated searches and simulated voice · item dates, same-day videos and visible previews",
            "zh": "模拟搜索和语音对话 · 查询拍摄日期、查找当天视频与显示预览"
          },
          "at": "2026-12-24",
          "state": "verified"
        },
        {
          "kind": "local",
          "label": {
            "en": "Edge and WebKit · simulated voice search, date clarification and pick review after zero matches",
            "zh": "Edge 和 WebKit · 模拟语音查找、追问日期及零结果时核对已选画面"
          },
          "at": "2026-12-27",
          "state": "verified"
        },
        {
          "kind": "local",
          "label": {
            "en": "Edge and WebKit · 17 turns with language changes, watch time, a reload and recovery from a temporary error",
            "zh": "Edge 和 WebKit · 17 轮中英文对话，涵盖视频总时长、刷新和临时错误恢复"
          },
          "at": "2026-12-27",
          "state": "verified"
        },
        {
          "kind": "local",
          "label": {
            "en": "Edge and WebKit · 26 turns, including 13 simulated voice turns, month and year in either order, and a return to the last matches",
            "zh": "Edge 和 WebKit · 26 轮对话，其中 13 轮为模拟语音，验证先说月份或先说年份都能补全日期，并能回到上次有结果的搜索"
          },
          "at": "2026-12-28",
          "state": "verified"
        },
        {
          "kind": "windows",
          "label": {
            "en": "PR #174 · In generated searches, “Only videos” and “只看视频” kept September and the selected person.",
            "zh": "PR #174 · 使用测试数据追问「只看视频」或「Only videos」后，小贾保留了九月和选定的人物。"
          },
          "at": "2026-12-30",
          "state": "verified"
        }
      ]
    },
    {
      "id": "search-result-handoff",
      "area": "search",
      "stage": "delivered",
      "priority": "next",
      "title": {
        "en": "Result selection & resumption",
        "zh": "结果选择与恢复"
      },
      "summary": {
        "en": "Review the order of your photos and videos before opening them in an album or story.",
        "zh": "先核对照片和视频的顺序，再用它们制作相册或故事。"
      },
      "implementation": [
        {
          "en": "Choose story frames across result pages. After a reload in the same tab, reopening the conversation can recover the selection after checking the exact current result and selected pages.",
          "zh": "可跨结果页选择故事画面。同一标签页重新加载后，再打开对话并核实原结果与相关页，即可恢复选择。"
        },
        {
          "en": "In the local version, turn on Keep picks across searches and choose up to 24 photos or videos. Say “Make a story from my picks” to review them. You decide what to write and when to save.",
          "zh": "在本地版本中开启「跨搜索保留选择」，最多可选 24 项。说「把我选的照片做成故事」就能核对顺序，由你决定怎么写、何时保存。"
        },
        {
          "en": "In the local version, say “Sort my picks oldest first” or choose a date order. Review the thumbnails, then apply or cancel. Same-day picks keep their order and undated items stay in place.",
          "zh": "在本地版本中，说「把我选的从早到晚排一下」，或点选日期顺序。看过缩略图后再确认或取消。同一天的画面保持原顺序，日期未知的留在原位。"
        },
        {
          "en": "In local review, try “Find our Taiyuan trip, choose the best moments, and prepare a birthday story” or pick a theme after Search. Jude suggests up to six moments by date and media type. Confirm your picks to open an unsaved outline.",
          "zh": "本地审阅版可以试试「找一下我们太原旅行的照片和视频，挑几个精彩瞬间，准备一个生日故事」，也可以在搜索后选主题。小贾会按日期和媒体类型建议最多六个画面，确认后才打开未保存的大纲。"
        },
        {
          "en": "A library owner can open the ordered selection in a new album draft, review the cover and explicitly save it in the current library.",
          "zh": "相册库所有者可按已选顺序创建相册草稿，检查封面后明确保存到当前相册库。"
        },
        {
          "en": "In the local version, type or say “next page”, then “open item 21”. You can also tap the thumbnail. Closing the preview keeps the same page, reply and selection.",
          "zh": "在本地版本中，输入或说「下一页」，再说「打开第 21 项」，也可以直接点缩略图。关闭预览后，仍停留在原页、原回复，勾选顺序不变。"
        }
      ],
      "gaps": [
        {
          "en": "Selection recovery still needs a household phone and tablet check.",
          "zh": "恢复选择仍待在家庭手机和平板上验证。"
        }
      ],
      "next_step": {
        "en": "On a family phone, pick a photo and a video in different searches. Reorder them, reopen the chat in the same tab, then save and reopen the story.",
        "zh": "在家人的手机上分两次搜索，勾选一张照片和一段视频。调整顺序，在同一标签页重新打开对话，再保存并重新打开故事。"
      },
      "delivery_note": {
        "en": "Windows previously passed same-search recovery after “Why this match?”. Cross-search picks, ordering and story outlines have local checks only. Optional Qwen ordering still needs a real model and device trial.",
        "zh": "Windows 此前已验证「为什么匹配？」后在同一次搜索中恢复选择。跨搜索选择、排序和主题故事大纲仅在本地验证。可选的 Qwen 排序建议仍待真实模型和设备验证。"
      },
      "acceptance_note": {
        "en": "The saved selection needs the same account, library, result and current source revisions.",
        "zh": "恢复选择须与账户、相册库、搜索结果及当前来源版本一致。"
      },
      "evidence": [
        {
          "kind": "source",
          "label": {
            "en": "ROADMAP.md · FEATURES.md",
            "zh": "ROADMAP.md · FEATURES.md"
          },
          "at": "2026-11-24",
          "state": "partial"
        },
        {
          "kind": "local",
          "label": {
            "en": "Generated Web check · select across pages and recover",
            "zh": "合成网页测试 · 跨页选择与恢复"
          },
          "at": "2026-11-26",
          "state": "verified"
        },
        {
          "kind": "windows",
          "label": {
            "en": "PR #144 · signed-in selection recovery and story handoff",
            "zh": "PR #144 · 登录后恢复选择并带入故事"
          },
          "at": "2026-11-26",
          "state": "verified"
        },
        {
          "kind": "local",
          "label": {
            "en": "Local Edge · typed, tapped and simulated spoken preview round trips",
            "zh": "本地 Edge · 键入、点按和模拟语音打开预览再返回"
          },
          "at": "2026-12-13",
          "state": "verified"
        },
        {
          "kind": "local",
          "label": {
            "en": "Generated media · video first, photo second after reload, chapter edits, save and reopen",
            "zh": "合成素材 · 刷新、分章、保存并重新打开后，视频仍在照片前面"
          },
          "at": "2026-12-27",
          "state": "verified"
        },
        {
          "kind": "local",
          "label": {
            "en": "Edge and WebKit · simulated speech and model reply, three photos and one video in approved order after reload and editor handoff",
            "zh": "Edge 和 WebKit · 模拟语音与模型回复，刷新并打开编辑器后，三张照片和一段视频仍按确认的顺序排列"
          },
          "at": "2026-12-28",
          "state": "verified"
        },
        {
          "kind": "local",
          "label": {
            "en": "Edge and WebKit · 45 synthetic matches, six suggestions and five approved frames in order after a simulated voice follow-up and retry",
            "zh": "Edge 和 WebKit · 模拟语音追问，45 项合成结果中建议 6 项，重试后按顺序带入确认的 5 项"
          },
          "at": "2026-12-28",
          "state": "verified"
        }
      ]
    },
    {
      "id": "page-local-photo-stacks",
      "area": "grouping",
      "stage": "delivered",
      "priority": "next",
      "title": {
        "en": "Similar-photo stacks",
        "zh": "相似照片堆叠"
      },
      "summary": {
        "en": "Reduce gallery clutter with visual groups while keeping originals intact.",
        "zh": "用视觉分组减少相册杂乱，同时保留原始媒体。"
      },
      "implementation": [
        {
          "en": "Page-local stacks and focused detail layout are implemented.",
          "zh": "已实现当前页堆叠与聚焦详情布局。"
        }
      ],
      "gaps": [
        {
          "en": "Similarity quality and phone/TV interaction need household acceptance.",
          "zh": "相似性质量及手机／电视交互仍需家庭验收。"
        }
      ],
      "next_step": {
        "en": "Explain why items were grouped and make opening the original straightforward.",
        "zh": "解释分组原因，让打开原始项目更直接。"
      },
      "delivery_note": {
        "en": "Focused phone details had recorded EN/中文 visual acceptance.",
        "zh": "聚焦手机详情已有英／中文视觉验收记录。"
      },
      "acceptance_note": {
        "en": "Page-local grouping is distinct from full-library or activity grouping.",
        "zh": "当前页分组与全库分组、活动分组是不同能力。"
      },
      "evidence": [
        {
          "kind": "local",
          "label": {
            "en": "LIBRARY_PHOTO_STACKS.md · FEATURES.md",
            "zh": "LIBRARY_PHOTO_STACKS.md · FEATURES.md"
          },
          "at": "2026-10-26",
          "state": "verified"
        }
      ]
    },
    {
      "id": "library-wide-photo-stacks",
      "area": "grouping",
      "stage": "in_progress",
      "priority": "now",
      "title": {
        "en": "Library-wide grouping refresh",
        "zh": "全库分组刷新"
      },
      "summary": {
        "en": "Refresh persistent visual grouping through the existing scheduled worker.",
        "zh": "通过现有定时工作进程刷新持久化视觉分组。"
      },
      "implementation": [
        {
          "en": "Windows grouping worker and recurring refresh have prior accepted runs.",
          "zh": "Windows 分组工作进程与定时刷新已有验收通过的运行记录。"
        },
        {
          "en": "The 24 November API/task binding passed a scheduled SYSTEM run with the native job drained and closed.",
          "zh": "11 月 24 日的 API／任务绑定通过了 SYSTEM 定时运行验证，原生作业已排空并关闭。"
        }
      ],
      "gaps": [
        {
          "en": "Household grouping quality and predictable refresh outcomes after library changes remain open.",
          "zh": "真实家庭分组质量，以及相册变更后的可预期刷新效果，仍待完善。"
        }
      ],
      "next_step": {
        "en": "Review a real stack and verify the next applicable full refresh after an authorized change to the selected library.",
        "zh": "查看实际照片组，并在授权变更所选图库后验证下一次适用的完整刷新。"
      },
      "delivery_note": {
        "en": "The current Windows binding returned REFRESH_READY with zero updates. The later thumbnail installation read back the same grouping task definition. A changed-library full sweep remains open.",
        "zh": "当前 Windows 绑定返回 REFRESH_READY 且更新数为零。随后安装缩略图任务时，读回的分组任务定义保持一致。图库变化后完成全量刷新仍待验证。"
      },
      "acceptance_note": {
        "en": "Task binding, completed cache refresh and household grouping quality are separate outcomes.",
        "zh": "任务版本绑定、缓存刷新完成与家庭分组质量是不同成果。"
      },
      "evidence": [
        {
          "kind": "windows",
          "label": {
            "en": "LIBRARY_PHOTO_STACKS.md · Windows deployment reconciliation",
            "zh": "LIBRARY_PHOTO_STACKS.md · Windows 部署衔接记录"
          },
          "at": "2026-11-24",
          "state": "partial"
        },
        {
          "kind": "windows",
          "label": {
            "en": "Groups visible after Search rollout, sweep deferred",
            "zh": "搜索发布后分组仍可查看，完整扫描暂缓"
          },
          "at": "2026-11-25",
          "state": "partial"
        },
        {
          "at": "2026-11-28",
          "label": {
            "en": "Current grouping task preserved during Family thumbnail installation",
            "zh": "安装家庭缩略图任务时保留当前分组任务"
          }
        }
      ]
    },
    {
      "id": "activity-memory-grouping",
      "area": "grouping",
      "stage": "in_progress",
      "priority": "next",
      "title": {
        "en": "Activities & memory groups",
        "zh": "活动与记忆分组"
      },
      "summary": {
        "en": "Organize related moments into meaningful activities, not only look-alike images.",
        "zh": "将相关时刻整理成有意义的活动，而不仅是外观相似的图片。"
      },
      "implementation": [
        {
          "en": "The Web editor can add same-day media or split a group. Stories can load older saved groups, keep choices across pages, and start an unsaved story or review a combined group.",
          "zh": "网页编辑器可添加同日媒体或拆分回忆组。「故事」可查看较早保存的组，跨页保留选择，再开启未保存故事或审核合并组。"
        }
      ],
      "gaps": [
        {
          "en": "Automatic event discovery across devices and household review remain open.",
          "zh": "跨设备自动识别活动和家庭使用验收仍待完成。"
        }
      ],
      "next_step": {
        "en": "Try the editable groups with a small reviewed set of family events.",
        "zh": "用一小组可审阅的家庭活动试用可编辑的回忆组。"
      },
      "delivery_note": {
        "en": "Generated checks covered older pages, group order, revoked media and duplicate-free combine retries. The optional editor remains a separate Windows release.",
        "zh": "合成测试覆盖了旧组分页、分组顺序、已撤回媒体及合并重试去重。可选编辑器仍待单独发布到 Windows。"
      },
      "acceptance_note": {
        "en": "Family usefulness must be evaluated directly.",
        "zh": "家庭实用性必须直接评价。"
      },
      "evidence": [
        {
          "kind": "source",
          "label": {
            "en": "ROADMAP.md · FEATURES.md",
            "zh": "ROADMAP.md · FEATURES.md"
          },
          "at": "2026-11-24",
          "state": "partial"
        },
        {
          "kind": "source",
          "label": {
            "en": "AUDIT_RECONCILIATION_2026-11-24.md",
            "zh": "AUDIT_RECONCILIATION_2026-11-24.md"
          },
          "at": "2026-11-25",
          "state": "verified"
        },
        {
          "kind": "local",
          "label": {
            "en": "Generated API and Web checks · older private groups",
            "zh": "合成 API 与网页测试 · 较早的私密回忆组"
          },
          "at": "2026-11-26",
          "state": "verified"
        }
      ]
    },
    {
      "id": "story-editor-and-sources",
      "area": "stories",
      "stage": "delivered",
      "priority": "next",
      "title": {
        "en": "Stories & source attribution",
        "zh": "故事与来源标注"
      },
      "summary": {
        "en": "Keep original contributions separate from drafts and adopted stories.",
        "zh": "将原始贡献、草稿与已采纳故事明确区分。"
      },
      "implementation": [
        {
          "en": "Story editing and source links are available. Selected-source drafts show the original wording and let the author keep it for one chapter while reviewing the rest.",
          "zh": "已有故事编辑和来源关联。使用所选资料生成的草稿可与原文对照，可保留某一章原文并继续审核其余章节。"
        },
        {
          "en": "Find saved stories by title across the current library, with the same theme filters and pagination.",
          "zh": "可在当前相册库按标题查找已保存的故事，并结合现有主题筛选和分页。"
        },
        {
          "en": "Windows Web supports up to 48 photos and videos in 12 chapters, with up to four items per chapter.",
          "zh": "Windows 网页故事最多可包含 48 项照片和视频，共 12 章，每章最多 4 项。"
        },
        {
          "en": "Local checks cover reopening a 48-item Android draft, adopting reviewed wording in later chapters, and keeping memoirs with full-size stories visible on the shelf.",
          "zh": "本地检查覆盖了重新打开含 48 项素材的 Android 草稿、采纳后续章节的已审阅文字，以及让包含完整 48 项素材故事的回忆录继续显示在书架上。"
        },
        {
          "en": "A generated Web test added a source to Chapter 12, saved the link and reopened the story with all 48 items in order.",
          "zh": "网页模拟测试在第 12 章添加素材并保存关联，重新打开后 48 项素材的顺序保持不变。"
        }
      ],
      "gaps": [
        {
          "en": "The signed-in Chapter 12 chooser, chapter review and title search still need a household check. The expanded Android editor needs a check on an installed phone.",
          "zh": "第 12 章已登录素材选择器、章节审核和标题搜索仍需家庭使用验证。扩展后的 Android 编辑器需要在已安装的手机上验证。"
        }
      ],
      "next_step": {
        "en": "Add and reorder sources in Chapter 12, then save and reopen a private draft to verify the same order.",
        "zh": "在第 12 章加入素材并调整顺序，然后保存和重新打开私有草稿，确认顺序一致。"
      },
      "delivery_note": {
        "en": "PR #145 expanded the Windows Web editor and API. A Windows fixture saved and reopened 48 ordered items, and a signed-in private draft reopened in the same order.",
        "zh": "PR #145 扩容了 Windows 网页编辑器和 API。Windows 合成数据测试保存并重新打开了 48 项有序素材；登录后重新打开私密草稿也保留了原顺序。"
      },
      "acceptance_note": {
        "en": "AI edits remain proposals; originals and ownership are preserved.",
        "zh": "AI 修改始终是建议；原文与归属保持保留。"
      },
      "evidence": [
        {
          "kind": "family",
          "label": {
            "en": "FEATURES.md · FEATURES.md",
            "zh": "FEATURES.md · FEATURES.md"
          },
          "at": "2026-11-23",
          "state": "partial"
        },
        {
          "kind": "local",
          "label": {
            "en": "Generated API and Web checks · chapter review and saved title search",
            "zh": "合成 API 与网页测试 · 逐章审阅和已保存故事标题查找"
          },
          "at": "2026-11-26",
          "state": "verified"
        },
        {
          "kind": "windows",
          "label": {
            "en": "PR #145 · 48 ordered items across 12 chapters",
            "zh": "PR #145 · 12 章共 48 项有序素材"
          },
          "at": "2026-11-26",
          "state": "verified"
        },
        {
          "kind": "local",
          "label": {
            "en": "Local Web and database · Chapter 12 chooser with 48 items",
            "zh": "本地网页与数据库 · 48 项素材故事的第 12 章选择器"
          },
          "at": "2026-12-13",
          "state": "verified"
        }
      ]
    },
    {
      "id": "saved-story-refinement",
      "area": "stories",
      "stage": "in_progress",
      "priority": "next",
      "title": {
        "en": "Automatic story refinement",
        "zh": "自动故事润色"
      },
      "summary": {
        "en": "Correct transcript errors and repetition, then propose readable prose.",
        "zh": "纠正转写错误与重复表达，再提出流畅可读的叙述。"
      },
      "implementation": [
        {
          "en": "Saved Stories can open a prepared AI draft directly and highlight wording changes next to the original. The author can choose which chapters enter the editor and explicitly save the review result.",
          "zh": "可从「已保存的故事」直接打开待核对的 AI 草稿，与原文对照查看标出的文字变化。作者可选择带入编辑的章节，并在核实后明确保存。"
        },
        {
          "en": "The reader can retry eligible local processing failures for the same saved revision.",
          "zh": "阅读器可在同一已保存版本中重试符合条件的本地处理失败。"
        }
      ],
      "gaps": [
        {
          "en": "The reviewed draft missed name corrections and retained awkward repetition.",
          "zh": "已审阅草稿仍漏改姓名，并保留不自然重复。"
        }
      ],
      "next_step": {
        "en": "Combine local name grounding with factual, reviewable refinement and uncertainty.",
        "zh": "结合本地姓名依据，进行保留事实、可审阅且表达不确定性的润色。"
      },
      "delivery_note": {
        "en": "The new review controls passed generated browser checks. Local model quality and the new Windows build still need direct acceptance.",
        "zh": "新的审阅操作通过了合成浏览器测试。本地模型质量以及新的 Windows 版本仍待直接验收。"
      },
      "acceptance_note": {
        "en": "Do not invent facts or silently replace the original story.",
        "zh": "不编造事实，不悄悄替换原始故事。"
      },
      "evidence": [
        {
          "kind": "source",
          "label": {
            "en": "ROADMAP.md · local story role contracts",
            "zh": "ROADMAP.md · 本地故事角色契约"
          },
          "at": "2026-11-24",
          "state": "partial"
        },
        {
          "kind": "local",
          "label": {
            "en": "Generated API and Web checks · open and choose draft chapters",
            "zh": "合成 API 与网页测试 · 打开草稿并选择章节"
          },
          "at": "2026-11-26",
          "state": "verified"
        }
      ]
    },
    {
      "id": "name-grounded-story-roles",
      "area": "stories",
      "stage": "source_ready",
      "priority": "next",
      "title": {
        "en": "Local name grounding",
        "zh": "本地姓名依据"
      },
      "summary": {
        "en": "Use approved household context and role-specific local inference to resolve names.",
        "zh": "用获准家庭上下文与分角色本地推理辅助辨认姓名。"
      },
      "implementation": [
        {
          "en": "Grounding and separated story-role source work are prepared.",
          "zh": "姓名依据与独立故事角色源码已准备。"
        },
        {
          "en": "Two exact spellings reviewed for the same person can resolve to one canonical name. A known alias belonging to a different person keeps the ambiguous phrase available for review.",
          "zh": "同一人的两种已审阅写法可统一为一个规范名。若别名属于另一位已登记人物，会保留原有歧义片段供审阅。"
        },
        {
          "en": "Local checks show that a linked transcript can carry a verified spelling into the reviewed chapter after the editor changes the sentence. The original transcript stays intact.",
          "zh": "本地检查表明，即使润色改写了句式，已关联转写中有依据的姓名写法仍可带入该章的待审阅草稿，原始转写保持完整。"
        }
      ],
      "gaps": [
        {
          "en": "Exact runtime qualification and editorial acceptance remain open.",
          "zh": "精确运行环境验证与编辑质量验收仍未完成。"
        }
      ],
      "next_step": {
        "en": "Propose evidence-backed corrections; ask only when ambiguity cannot be resolved safely.",
        "zh": "提出有依据的纠错；仅在无法安全消除歧义时询问。"
      },
      "delivery_note": {
        "en": "Source-ready work is not an activated new story model or provider.",
        "zh": "源码就绪不等于新的故事模型或服务已启用。"
      },
      "acceptance_note": {
        "en": "Search and Jude must retain their qualified runtime behavior.",
        "zh": "搜索与小贾必须保持已验证运行行为。"
      },
      "evidence": [
        {
          "kind": "source",
          "label": {
            "en": "ROADMAP.md · story role implementation",
            "zh": "ROADMAP.md · 故事角色实现"
          },
          "at": "2026-11-24",
          "state": "partial"
        }
      ]
    },
    {
      "id": "cloud-proofreading",
      "area": "stories",
      "stage": "source_ready",
      "priority": "later",
      "title": {
        "en": "Optional cloud proofreading",
        "zh": "可选云端校对"
      },
      "summary": {
        "en": "Allow an author to preview exactly what would leave the local machine.",
        "zh": "让作者预览哪些内容将离开本地机器。"
      },
      "implementation": [
        {
          "en": "Opt-in preview and proofreading source boundaries are prepared.",
          "zh": "已准备主动选择、发送预览与校对源码边界。"
        }
      ],
      "gaps": [
        {
          "en": "Provider setup, privacy terms and exact-request qualification remain open.",
          "zh": "服务配置、隐私条款与精确请求验证仍未完成。"
        }
      ],
      "next_step": {
        "en": "Keep it off by default and require explicit consent for each send.",
        "zh": "默认关闭，每次发送都要求明确同意。"
      },
      "delivery_note": {
        "en": "No background cloud send or enabled cloud provider is claimed.",
        "zh": "不宣称已启用后台云端发送或云服务。"
      },
      "acceptance_note": {
        "en": "Only selected text may be sent; original media and private context stay local.",
        "zh": "只能发送选定文字；原始媒体与私密上下文保留本地。"
      },
      "evidence": [
        {
          "kind": "source",
          "label": {
            "en": "ROADMAP.md · cloud proofreading contracts",
            "zh": "ROADMAP.md · 云端校对契约"
          },
          "at": "2026-11-24",
          "state": "partial"
        }
      ]
    },
    {
      "id": "oral-history-intake-foundation",
      "area": "stories",
      "stage": "in_progress",
      "priority": "later",
      "title": {
        "en": "Oral history & memory hub",
        "zh": "口述历史与家庭记忆中心"
      },
      "summary": {
        "en": "Collect longer family accounts and connect them to people and moments.",
        "zh": "收集较长家庭叙述，并关联人物与时刻。"
      },
      "implementation": [
        {
          "en": "Authors can resume private recordings, play completed sections, and request local transcription with processing consent. They can edit and explicitly save reviewed wording while preserving the original audio.",
          "zh": "作者可以继续私密录音、回听已完成的段落，并在取得处理同意后发起本机转写。作者可以编辑并主动保存审阅文字，原始录音保持完整。"
        }
      ],
      "gaps": [
        {
          "en": "Physical capture, native transcription, source-linked story adoption and production storage qualification remain open.",
          "zh": "真机录音、本机转写效果、保留出处的故事采纳及生产存储验证仍待完成。"
        }
      ],
      "next_step": {
        "en": "Ship one resumable recording-to-reviewed-story journey before expanding automation.",
        "zh": "先交付一个可恢复的录音到已审阅故事流程，再扩展自动化。"
      },
      "delivery_note": {
        "en": "Generated checks covered exact retries, audio playback, transcript preview and reopening reviewed text. The recording and review features remain off in the deployed configuration.",
        "zh": "合成测试覆盖了无重复重试、回听、转写预览和重新打开审阅文字。已部署配置未启用录音与审阅功能。"
      },
      "acceptance_note": {
        "en": "Recording consent, attribution and author adoption remain explicit.",
        "zh": "录音同意、来源归属与作者采纳必须明确。"
      },
      "evidence": [
        {
          "kind": "source",
          "label": {
            "en": "ORAL_HISTORY_INTAKE_FOUNDATION.md",
            "zh": "ORAL_HISTORY_INTAKE_FOUNDATION.md"
          },
          "at": "2026-11-25",
          "state": "partial"
        }
      ]
    },
    {
      "id": "assistant-history-and-recovery",
      "area": "assistant",
      "stage": "in_progress",
      "priority": "next",
      "title": {
        "en": "Conversation context & recovery",
        "zh": "对话上下文与恢复"
      },
      "summary": {
        "en": "Resume an interrupted conversation without sending a question twice.",
        "zh": "中断后接着聊，避免把同一个问题发送两遍。"
      },
      "implementation": [
        {
          "en": "Jude can open the latest conversation in one step, show an admitted pending request and check its result. An explicit discard prevents that reply from entering the conversation.",
          "zh": "小贾可一步打开上次对话，查看服务器已接收的待处理请求，并核实结果。明确丢弃可阻止该回复写入对话。"
        },
        {
          "en": "Manage conversations can page past the first 50 while keeping your current conversation open.",
          "zh": "「管理对话」可翻页查看超过前 50 条的较早对话，当前对话继续打开。"
        },
        {
          "en": "Say “Continue our conversation about Taiyuan” to find a question from the last 30 days, even a follow-up. Choose a matching chat in this library to resume it.",
          "zh": "说“接着上次关于太原的对话”，就能在当前相册库近 30 天的提问里查找，包括追问。选中匹配的对话即可接着聊。"
        },
        {
          "en": "Optional Qwen topic suggestions can find earlier questions in another language. A local model compares recent questions in this library. The generator sees only the current topic. Review the excerpt and choose Open to continue.",
          "zh": "可选的 Qwen 话题推荐支持换一种语言找回对话。本地模型对比你在当前相册库中最近的提问，生成近义词的模型只接收当前话题。看过提问原文后，点「打开」接着聊。"
        },
        {
          "en": "If Jude suggests the wrong chat, choose “Not this chat” and add a clue. Your current chat, photos and unsent question stay in place while you search again.",
          "zh": "如果小贾找错了，点「不是这段对话」再补充一条线索。重新查找时，当前对话、照片和没发出去的问题都会保留。"
        },
        {
          "en": "When two conversations look alike, choose “Compare two similar questions” to read the excerpts. Open one or choose “Neither, try again” to edit the topic. This option is in local review.",
          "zh": "两段对话很相近时，可点「对比两条相近的提问」查看原文片段。选一段打开，或点「都不是，换个说法」修改话题。此功能正在本地评审。"
        },
        {
          "en": "Remember the day but not the words? In the local version, include a full date and choose “Chats mentioning that date”. Read up to three earlier questions before opening a chat. Your draft stays in place.",
          "zh": "记得日期，想不起原话？在本地测试版中，写明年月日，点「提到这一天的对话」，可先看最多 3 条提问，再选一段打开。还没发出去的文字会保留。"
        },
        {
          "en": "Editing the topic dismisses a comparison and hides ordinary matches. Undo the edit to restore ordinary matches without a new search.",
          "zh": "修改话题会关闭对比并隐藏普通结果。撤销修改即可恢复普通结果，无需再次搜索。"
        },
        {
          "en": "Say “I prefer short answers and slower speech” to preview a change. Confirm before Jude remembers your reply language, Search summary length or speech speed across libraries.",
          "zh": "说“以后用中文回答，简短一点，语速慢一点”，可先预览更改。确认后，小贾会为你的账号保存回复语言、搜索摘要长度或语速，适用于所有相册库。"
        },
        {
          "en": "The local version can hold an unsent question in the original tab for up to 15 minutes. Choose Resume editing after returning. Reloading or closing the tab clears it.",
          "zh": "本地版本可以在原标签页内暂存未发送的问题，最长 15 分钟。返回后可选择继续编辑。刷新或关闭标签页会清除暂存。"
        },
        {
          "en": "If a saved result expires, review the last question in a new chat before sending. A full conversation stays readable while you start another one.",
          "zh": "已保存的结果过期后，可以在新对话里编辑上次的问题，确认后再发送。对话达到上限后仍可查看并另开新对话。"
        }
      ],
      "gaps": [
        {
          "en": "Similar events can still be confused. Before wider use, aim for 20/24 correct first choices on new paraphrases, ten safe empty results on absent topics and a warm median below one second. Test a real interruption, spoken follow-up and preference changes across devices.",
          "zh": "小贾仍可能混淆相似事件。扩大试用前，目标是 24 个新的改述问题中至少 20 个首选正确，10 个无匹配的问题都不误荐，预热后的耗时中位数低于一秒。还需实测中断恢复、语音追问和跨设备偏好更改。"
        }
      ],
      "next_step": {
        "en": "Find a chat by a later question on a second device. Check that the date filter and saved preferences carry over.",
        "zh": "换一台设备，通过后续追问找回对话，检查日期条件和已保存的偏好是否保留。"
      },
      "delivery_note": {
        "en": "A local hour-long Edge test kept the date and person through 60 turns. After sign-in expired, the previous question could be edited and sent again explicitly.",
        "zh": "本地 Edge 连续一小时的 60 轮测试保留了日期和人物条件。登录过期后，重新登录可编辑原问题，确认后再次发送。"
      },
      "acceptance_note": {
        "en": "The app checks the account, library, conversation and exact request before showing or discarding a pending reply.",
        "zh": "显示或丢弃待处理回复前，应用核实账户、相册库、对话和具体请求。"
      },
      "evidence": [
        {
          "kind": "source",
          "label": {
            "en": "ROADMAP.md · assistant lifecycle contracts",
            "zh": "ROADMAP.md · 助手生命周期契约"
          },
          "at": "2026-11-24",
          "state": "partial"
        },
        {
          "kind": "local",
          "label": {
            "en": "Generated API and Web checks · reopen, recover and discard",
            "zh": "合成 API 与网页测试 · 重开、恢复与丢弃请求"
          },
          "at": "2026-11-26",
          "state": "verified"
        },
        {
          "kind": "local",
          "label": {
            "en": "Generated account · 60 turns, expiry, sign-in and explicit recovery",
            "zh": "模拟账号 · 60 轮对话、登录过期、重新登录和主动恢复"
          },
          "at": "2026-12-13",
          "state": "verified"
        },
        {
          "kind": "local",
          "label": {
            "en": "Edge and WebKit · simulated voice and model, February video recall by paraphrase and conflicting changes in two tabs",
            "zh": "Edge 与 WebKit · 模拟语音和模型，换种说法找回二月视频对话，验证双标签页设置冲突"
          },
          "at": "2026-12-28",
          "state": "verified"
        },
        {
          "kind": "local",
          "label": {
            "en": "Mac CPU · Qwen embeddings found 22/24 paraphrases on the original set and 19/24 on a harder repeat. On a fresh family test, 20/24 first choices were correct, one was wrong and three had no suggestion. Two of ten absent topics drew a suggestion.",
            "zh": "Mac 本机 CPU · Qwen 语义检索在原题中首选命中 22/24，难题复测命中 19/24。新编的家庭场景中，首选命中 20/24，误荐 1 次，未推荐 3 次。10 个无匹配问题中有 2 个被误荐。"
          },
          "at": "2026-12-29",
          "state": "partial"
        },
        {
          "kind": "local",
          "label": {
            "en": "After the weekday fix, the same family test scored 20/24 with four abstentions. All eight exact lookups passed. Jude stayed silent on 9/10 absent topics and confused a spoon with a cup. Warm median 0.51 s, p95 0.94 s. The slowest cold lookup took 8.69 s.",
            "zh": "修正星期识别后，用同一组家庭场景复测，首选命中 20/24，另外 4 次未推荐。8 个原词查找均通过。无匹配问题中有 9/10 未误荐，剩下 1 次把量勺当成了量杯。预热后耗时中位数为 0.51 秒，95% 的查找在 0.94 秒内完成。冷启动时最慢为 8.69 秒。"
          },
          "at": "2026-12-29",
          "state": "partial"
        },
        {
          "kind": "local",
          "label": {
            "en": "A new bilingual test with similar objects and actions found 16/24 paraphrases, 8/8 exact phrases and 8/10 correct empty results. The initial warm median was 0.79 s. The slowest first lookup took 15.14 s. After a fix for direction and delivery, the same test kept 16/24 and returned 10/10 correct empty results.",
            "zh": "新一组双语测试包含相似物品和动作。改述问题命中 16/24，原词命中 8/8，无匹配问题中有 8/10 未误荐。首轮预热后耗时中位数为 0.79 秒，首次测试最慢为 15.14 秒。修正方向和交付方式的识别后，同题复测仍命中 16/24，10 个无匹配问题均未误荐。"
          },
          "at": "2026-12-29",
          "state": "partial"
        },
        {
          "kind": "local",
          "label": {
            "en": "Chromium and WebKit · local Qwen with simulated speech found a February correction after reload. The user chose Open before asking which video was longest. In WebKit a saved story kept both clips in the author’s chosen order and preserved the author’s words after a second reload.",
            "zh": "Chromium 与 WebKit · 使用本机 Qwen 和模拟语音，页面重载后找回了改到二月的对话。用户点「打开」后能继续问哪段视频最长。WebKit 中另存为故事后再次刷新，两个视频的顺序和作者原文均保留。"
          },
          "at": "2026-12-29",
          "state": "verified"
        },
        {
          "kind": "local",
          "label": {
            "en": "Mac · After choosing February over March in Chinese and English, Jude identified the longest February video as 103 seconds. On two earlier tests, Compare showed the right chat in 12 of 17 missed searches. Eight absent topics also offered a comparison.",
            "zh": "Mac · 中英文测试都能从二月和三月的对话中选回二月，继续问出最长视频为 103 秒。此前两组测试中，17 次未命中的查询有 12 次点对比后出现目标。另有 8 个不存在的话题也出现了对比选项。"
          },
          "at": "2026-12-29",
          "state": "partial"
        },
        {
          "kind": "local",
          "label": {
            "en": "A separate test with dates and media types found 15/24 paraphrases and 8/8 exact phrases. Jude left 8/10 absent topics empty. Two mistakes involved a different recording type or object color. Repeat requests took 356 ms at the median on the Mac.",
            "zh": "独立日期和媒体类型测试中，改述命中 15/24，原词命中 8/8，无匹配时正确留空 8/10。两次误荐分别混淆了录音和视频、物品颜色。Mac 复测耗时中位数为 356 毫秒。"
          },
          "at": "2026-12-29",
          "state": "partial"
        },
        {
          "kind": "local",
          "label": {
            "en": "For seasonal outings Jude found 10/24 new paraphrases. After changes it found 14/24 on the same questions. Correct empty answers rose from 7/10 to 10/10. The warm median was 200 ms on the Mac. Similar events still need a person to confirm the match.",
            "zh": "按季节找出游对话时，新题改述命中 10/24。改进后同题复测命中 14/24，无匹配时正确留空从 7/10 提升到 10/10。Mac 预热后耗时中位数为 200 毫秒。相似活动仍需本人确认。"
          },
          "at": "2026-12-29",
          "state": "partial"
        },
        {
          "kind": "local",
          "label": {
            "en": "Jude now checks which item you meant. The family test kept 20/24 paraphrases and stopped confusing a spoon with a cup. In a new test about belongings it found 15/24. After changes, correct empty answers rose from 7/10 to 9/10 on the same set. A car question still brought up a bicycle. Warm median on the Mac was 205 ms.",
            "zh": "小贾会核对你说的是哪件物品。家庭测试仍命中 20/24 个改述问题，量勺和量杯不再混淆。物品新题命中 15/24。改进后同题复测，正确留空从 7/10 提高到 9/10。问汽车时仍误荐了自行车对话。Mac 预热后耗时中位数为 205 毫秒。"
          },
          "at": "2026-12-29",
          "state": "partial"
        },
        {
          "kind": "local",
          "label": {
            "en": "Mac · Jude now distinguishes the car and bicycle questions in that test. The family names retest found 21/24 paraphrases. On new questions about specific dates, Jude found 10/24 and suggested a different repair for one absent topic.",
            "zh": "Mac · 复测时，小贾能区分上次混淆的汽车和自行车。涉及人名的家庭场景复测命中 21/24 个改述问题。具体日期新题命中 10/24，另有 1 次在找不到时误荐了另一段维修对话。"
          },
          "at": "2026-12-29",
          "state": "partial"
        },
        {
          "kind": "local",
          "label": {
            "en": "Mac · In 24 tests with two different events on the same day, Jude chose correctly 8 times and held back 16 times. Browsing by date showed both chats in all 24 tests. The person still chooses which to open.",
            "zh": "Mac · 24 组同日不同事件测试中，小贾选对了 8 次，另有 16 次没有直接推荐。按日期查看时，24 组都能看到两段对话，由本人决定打开哪段。"
          },
          "at": "2026-12-29",
          "state": "partial"
        }
      ]
    },
    {
      "id": "foreground-voice",
      "area": "assistant",
      "stage": "delivered",
      "priority": "next",
      "title": {
        "en": "Voice → Search → spoken reply",
        "zh": "语音 → 搜索 → 语音回复"
      },
      "summary": {
        "en": "Use an explicit foreground voice session with visible Pause and End controls.",
        "zh": "通过明确开启的前台语音会话交互，始终可见暂停与结束控制。"
      },
      "implementation": [
        {
          "en": "Windows HTTPS recognition, matching receipt, Search and reply audio passed together.",
          "zh": "Windows HTTPS 识别、匹配回执、搜索与回复音频已联合通过。"
        },
        {
          "en": "Local checks cover skipping a spoken reply, saying “next page” and opening the number shown on a thumbnail. Closing the preview returns to the reply with the microphone off.",
          "zh": "本地已验证跳过播报、说「下一页」翻页，以及按缩略图上的编号打开预览。关闭预览会回到原回复，麦克风保持关闭。"
        },
        {
          "en": "An optional 0.85× playback speed uses the same spoken reply audio. Jude remembers the setting for the signed-in account.",
          "zh": "可选择以 0.85 倍速度播放同一语音回复。小贾会为当前登录账户保存此偏好。"
        },
        {
          "en": "Jude can answer briefly or in detail, in your chosen language. An unsent typed question stays in place while you speak.",
          "zh": "小贾可按所选语言简短或详细地回答。语音交流时，已输入但尚未发送的问题会保留。"
        }
      ],
      "gaps": [
        {
          "en": "Naturalness and physical browser microphone/speaker acceptance are still open.",
          "zh": "声音自然度及浏览器真实麦克风／扬声器验收仍待完成。"
        }
      ],
      "next_step": {
        "en": "Improve natural turn taking and voice choice without hidden recording or cloud fallback.",
        "zh": "改善自然轮次切换与声音选择，不隐藏录音，也不暗中切换云端。"
      },
      "delivery_note": {
        "en": "The October 29 Windows exercise completed in 28.688 seconds with 20 result cards.",
        "zh": "10 月 29 日 Windows 流程在 28.688 秒内完成，并返回 20 张结果卡片。"
      },
      "acceptance_note": {
        "en": "Physical microphone and speaker acceptance for the current call view, filter follow-ups and later-page voice actions remains open.",
        "zh": "当前语音通话界面、条件追问和后续页语音操作的真机麦克风与扬声器验收尚未完成。"
      },
      "evidence": [
        {
          "kind": "windows",
          "label": {
            "en": "RELEASE_2026-10-29.md · voice delivery",
            "zh": "RELEASE_2026-10-29.md · 语音交付"
          },
          "at": "2026-10-29",
          "state": "verified"
        },
        {
          "kind": "local",
          "label": {
            "en": "Browser with simulated audio · page controls, Pause, Skip and return",
            "zh": "浏览器模拟语音 · 翻页、暂停、跳过播报和返回"
          },
          "at": "2026-12-13",
          "state": "verified"
        }
      ]
    },
    {
      "id": "native-phone-and-tv-clients",
      "area": "clients",
      "stage": "in_progress",
      "priority": "later",
      "title": {
        "en": "Phone & TV clients",
        "zh": "手机与电视客户端"
      },
      "summary": {
        "en": "Bring protected browsing, playback and Search to household devices.",
        "zh": "让家庭设备使用受保护浏览、播放与搜索。"
      },
      "implementation": [
        {
          "en": "Android phone/TV source and local build evidence exist.",
          "zh": "已有 Android 手机／电视源码与本地构建证据。"
        },
        {
          "en": "The Android emulator verified confirmation before resuming on metered or unknown networks and reuse of the saved offset after a pause.",
          "zh": "Android 模拟器已验证计费或未知网络恢复上传前的确认，以及暂停后沿用已保存的传输进度。"
        },
        {
          "en": "The Android reader can restore a saved position in chapters 10 to 12 in local tests. The installed version still needs a device check.",
          "zh": "本地测试确认 Android 阅读器可恢复第 10 至 12 章的阅读位置。设备上的安装版本仍需验证。"
        }
      ],
      "gaps": [
        {
          "en": "Automatic mobile backup, iOS and private TV pairing are open. Installed artifacts, signing continuity and physical playback need current evidence.",
          "zh": "手机自动备份、iOS 原生端与私密电视配对仍待开发。已安装版本、签名连续性与真机播放仍需验证。"
        }
      ],
      "next_step": {
        "en": "Finish one installed-client journey before claiming cross-device parity.",
        "zh": "先完成一个已安装客户端流程，再宣称跨设备能力一致。"
      },
      "delivery_note": {
        "en": "A source build or old CI pass does not establish the installed version.",
        "zh": "源码构建或旧 CI 通过不能证明当前安装版本。"
      },
      "acceptance_note": {
        "en": "Phone, TV and Web acceptance stay separate.",
        "zh": "手机、电视与网页验收分别记录。"
      },
      "evidence": [
        {
          "kind": "source",
          "label": {
            "en": "FEATURES.md · FEATURES.md",
            "zh": "FEATURES.md · FEATURES.md"
          },
          "at": "2026-11-24",
          "state": "partial"
        },
        {
          "kind": "source",
          "label": {
            "en": "ANDROID_UPLOAD_RECOVERY.md",
            "zh": "ANDROID_UPLOAD_RECOVERY.md"
          },
          "at": "2026-11-25",
          "state": "verified"
        },
        {
          "kind": "local",
          "label": {
            "en": "PR #160 · Android reader resume tests",
            "zh": "PR #160 · Android 阅读位置恢复测试"
          },
          "at": "2026-12-12",
          "state": "verified"
        }
      ]
    },
    {
      "id": "web-assistant-redesign",
      "area": "clients",
      "stage": "delivered",
      "priority": "now",
      "title": {
        "en": "Modern bilingual Web UI",
        "zh": "现代双语网页界面"
      },
      "summary": {
        "en": "A consistent assistant, story workspace and responsive navigation.",
        "zh": "统一的助手、故事工作区与响应式导航。"
      },
      "implementation": [
        {
          "en": "The new UI passed responsive/large-text checks, actual Windows SYSTEM startup, trusted HTTPS checks and the repaired grouping binding.",
          "zh": "新版界面已通过响应式／大字检查、实际 Windows SYSTEM 启动、可信 HTTPS 检查及修复后的分组版本绑定。"
        },
        {
          "en": "The reviewed UI-only deployment path updates eligible static files without restarting the API.",
          "zh": "经过验证的网页独立部署流程可更新符合条件的静态文件，无需重启 API。"
        },
        {
          "en": "A compact page bar makes more room for the first preview. At large text sizes, the arrows keep their screen reader labels.",
          "zh": "紧凑翻页栏为首张预览留出空间。放大文字时，翻页按钮仍有可供读屏使用的标签。"
        }
      ],
      "gaps": [
        {
          "en": "Family feedback on the installed interface and real voice interactions is still pending.",
          "zh": "已部署界面的家庭反馈与真实语音交互体验仍待确认。"
        }
      ],
      "next_step": {
        "en": "Measure time to first gallery thumbnails and collect concrete desktop and phone feedback on Jude’s call view.",
        "zh": "测量首批相册缩略图显示耗时，并收集桌面和手机使用小贾通话界面的具体反馈。"
      },
      "delivery_note": {
        "en": "PR #160 brought mobile reader controls and Jude reply positioning to Windows. The 30 December web release includes the compact page bar and recovery screens. Check both on a signed-in phone.",
        "zh": "PR #160 已在 Windows 上更新移动端阅读控件和小贾回复定位。12 月 30 日发布的网页已包含紧凑翻页栏和恢复界面，仍需在手机上登录试用。"
      },
      "acceptance_note": {
        "en": "Local rendering, HTTPS and family/device taste remain distinct.",
        "zh": "本地渲染、HTTPS 与家庭／设备审美体验分别记录。"
      },
      "evidence": [
        {
          "kind": "windows",
          "label": {
            "en": "ROADMAP.md · Windows UI recovery and current grouping binding",
            "zh": "ROADMAP.md · Windows 界面恢复与当前分组版本绑定"
          },
          "at": "2026-11-24",
          "state": "verified"
        },
        {
          "at": "2026-11-28",
          "label": {
            "en": "Verified Windows UI-only delivery and overlay readback",
            "zh": "Windows 网页独立部署及覆盖文件读回验证"
          }
        },
        {
          "kind": "windows",
          "label": {
            "en": "PR #160 · Windows served the updated Web files",
            "zh": "PR #160 · Windows 已提供新版网页文件"
          },
          "at": "2026-12-12",
          "state": "verified"
        },
        {
          "kind": "local",
          "label": {
            "en": "Generated Edge checks · 320 px at 200% text, 390 px and desktop",
            "zh": "本地 Edge 模拟检查 · 320 像素宽度放大文字至 200%、390 像素与桌面版"
          },
          "at": "2026-12-13",
          "state": "verified"
        },
        {
          "kind": "local",
          "label": {
            "en": "Chromium and WebKit · six tabs fit on one row at 390 px. Location filters and the Jude heading fit at 320 px with 200% text in both languages.",
            "zh": "Chromium 与 WebKit · 390 像素宽时六个标签排成一行。320 像素宽、文字放大至 200% 时，中英文地点筛选和小贾标题都能完整显示。"
          },
          "at": "2026-12-29",
          "state": "verified"
        }
      ]
    },
    {
      "id": "rust-production-kernels",
      "area": "performance",
      "stage": "delivered",
      "priority": "later",
      "title": {
        "en": "Targeted Rust kernels",
        "zh": "针对性 Rust 内核"
      },
      "summary": {
        "en": "Move measured hot loops to Rust while preserving the Python application contracts.",
        "zh": "将有测量依据的热点循环迁移到 Rust，保持 Python 应用契约。"
      },
      "implementation": [
        {
          "en": "Qualified vector/visual and photo-stack components have Windows delivery records.",
          "zh": "已验证的向量／视觉与照片分组组件已有 Windows 交付记录。"
        },
        {
          "en": "The Windows Rust text scorer passed 25 generated-data parity tests. Full Jude requests showed mixed latency, so Jude stays on Python.",
          "zh": "Windows Rust 文本评分器通过 25 项生成数据一致性测试。小贾端到端请求耗时有快有慢，因此继续使用 Python。"
        }
      ],
      "gaps": [
        {
          "en": "End-to-end gains must be repeatable on representative workloads before another production switch.",
          "zh": "下一次生产切换前，必须在有代表性的工作负载中重复验证端到端收益。"
        }
      ],
      "next_step": {
        "en": "Measure the signed-in gallery and representative searches before choosing the next CPU bottleneck to optimize.",
        "zh": "先测量已登录相册与有代表性的搜索，再选择下一个需要优化的 CPU 瓶颈。"
      },
      "delivery_note": {
        "en": "November 21 rollout accepted Rust components; the application remains Python with Rust kernels.",
        "zh": "11 月 21 日部署验收了 Rust 组件；应用仍是 Python 加 Rust 内核。"
      },
      "acceptance_note": {
        "en": "Search relevance, grouping quality and operational reliability are independent outcomes.",
        "zh": "搜索相关性、分组质量与运行可靠性是独立结果。"
      },
      "evidence": [
        {
          "kind": "windows",
          "label": {
            "en": "Rust rollout delivery · component qualification",
            "zh": "Rust 部署交付 · 组件验证"
          },
          "at": "2026-11-21",
          "state": "verified"
        },
        {
          "at": "2026-11-28",
          "label": {
            "en": "Windows Jude Rust parity and end-to-end latency fixture",
            "zh": "Windows 小贾 Rust 一致性与端到端耗时样例"
          }
        }
      ]
    },
    {
      "id": "semantic-rust-reuse",
      "area": "performance",
      "stage": "source_ready",
      "priority": "later",
      "title": {
        "en": "Semantic query reuse optimization",
        "zh": "语义查询复用优化"
      },
      "summary": {
        "en": "Reuse prepared native work when parity and measured benefit justify it.",
        "zh": "在行为一致且测量有收益时复用已准备的原生工作。"
      },
      "implementation": [
        {
          "en": "A Windows component qualification measured approximately 1.19× speedup.",
          "zh": "Windows 组件验证测得约 1.19 倍提速。"
        }
      ],
      "gaps": [
        {
          "en": "The new reuse path has not been activated in the live API.",
          "zh": "新的复用路径尚未在在线 API 启用。"
        }
      ],
      "next_step": {
        "en": "Integrate once the live delivery handoff is stable; measure full-request benefit.",
        "zh": "待在线部署衔接稳定后集成，并测量完整请求收益。"
      },
      "delivery_note": {
        "en": "Qualified component, not an enabled production optimization.",
        "zh": "这是已验证组件，不是已启用生产优化。"
      },
      "acceptance_note": {
        "en": "Keep existing search behavior and rollback intact.",
        "zh": "保持现有搜索行为与回退能力。"
      },
      "evidence": [
        {
          "kind": "windows",
          "label": {
            "en": "WINDOWS_PLAYBACK_QUERY_BUDGET.md · Rust qualification",
            "zh": "WINDOWS_PLAYBACK_QUERY_BUDGET.md · Rust 验证"
          },
          "at": "2026-11-24",
          "state": "verified"
        }
      ]
    },
    {
      "id": "installation-and-recovery",
      "area": "operations",
      "stage": "in_progress",
      "priority": "next",
      "title": {
        "en": "Installation and recovery",
        "zh": "安装与恢复"
      },
      "summary": {
        "en": "Make new installations and backup restores repeatable.",
        "zh": "让新安装和备份恢复可以可靠复现。"
      },
      "implementation": [
        {
          "en": "An extracted source package can provision a synthetic owner, import a photo and recover without restoring withdrawn access.",
          "zh": "解包后的源码可创建合成测试所有者、导入照片，并在恢复时保留已撤销的访问限制。"
        },
        {
          "en": "Native Windows Android checks now select a reusable Gradle cache and temporary files on a fixed data volume. Local tests cover the storage selection.",
          "zh": "Windows 本机 Android 检查会在本地固定数据盘复用 Gradle 缓存并放置临时文件。存储位置的选择已通过本地测试。"
        },
        {
          "en": "The merged Windows dependency launcher keeps locked Python and Web install caches and temporary files on the configured data drive. A disposable Windows checkout verified that system-profile caches stayed unchanged.",
          "zh": "已合并的 Windows 依赖工具将锁定的 Python 和网页安装缓存及临时文件放在指定数据盘。Windows 一次性检出验证了系统用户缓存保持不变。"
        }
      ],
      "gaps": [
        {
          "en": "Supported installers, service lifecycle and household recovery drills still need qualification.",
          "zh": "受支持的安装程序、服务生命周期与家庭恢复演练仍待验证。"
        }
      ],
      "next_step": {
        "en": "Rehearse the documented recovery flow with generated data for each supported platform.",
        "zh": "为各受支持平台用合成数据演练文档中的恢复流程。"
      },
      "delivery_note": {
        "en": "Source includes the D-drive development workflow and refusal diagnostics. Portable installer and production recovery journeys have their own qualification.",
        "zh": "源码已包含 D 盘开发流程和拒绝原因诊断。便携安装与生产恢复流程需要各自验收。"
      },
      "acceptance_note": {
        "en": "Record runtime, storage, rollback and restored permissions for each platform.",
        "zh": "按平台记录运行环境、存储、回滚与恢复后的权限。"
      },
      "evidence": [
        {
          "kind": "source",
          "label": {
            "en": "AUDIT_RECONCILIATION_2026-11-24.md",
            "zh": "AUDIT_RECONCILIATION_2026-11-24.md"
          },
          "at": "2026-11-25",
          "state": "verified"
        },
        {
          "at": "2026-11-28",
          "label": {
            "en": "Native Windows locked dependency install and data-drive isolation",
            "zh": "Windows 原生锁定依赖安装与数据盘隔离验证"
          }
        },
        {
          "kind": "windows",
          "label": {
            "en": "PR #174 · The previous service recovered after a startup failure. The corrected release passed 26 HTTPS checks. A full power cycle is still untested.",
            "zh": "PR #174 · 首次启动失败后，旧服务已恢复。修正后发布的版本通过 26 项 HTTPS 检查，尚未实测断电重启。"
          },
          "at": "2026-12-30",
          "state": "verified"
        },
        {
          "kind": "local",
          "label": {
            "en": "The launcher supports both startup interfaces in local tests and rejects unsupported photo settings before starting the server.",
            "zh": "本地启动测试兼容新旧两种接口。若启动接口不支持指定的照片设置，系统会在启动服务前拒绝该配置。"
          },
          "at": "2026-12-30",
          "state": "verified"
        }
      ]
    }
  ],
  "reference_links": []
};
