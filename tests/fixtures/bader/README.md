# Bader 数值回归输入

`NaCl_wcore/` 保留官方示例的原始文件，`NaCl_wcore.tar.gz` 保留对应来源包。本目录是开发验证资料，不是构建缓存，也不随免安装包分发。

来源为 Henkelman Bader 固定提交 `ede5282a8e6b2a7a45724125043771761ef7f6c0` 的 `examples/NaCl_wcore.tar.gz`。来源包 SHA256：`c280e44d22da8811e3a61f33a7bbf601aabc7dfb760617b840ad0f5769245f06`。

`electron/wavefunction-bader.test.ts` 默认读取这里的 `CHGCAR`、`CHGCAR_sum` 和实际参考 `POTCAR`。测试运行输出使用系统临时目录并自动清理，不写回这些输入。仍可用 `ILLUMINATE_BADER_REFERENCE_DIR` 指定另一份参考目录。

本次从旧构建目录迁移的逐文件哈希见 `docs/maintenance/cleanup-2026-10-24/fixture-moves.json`。删除这些输入会使依赖样例的数值检查跳过，不能把它们当垃圾清理。
