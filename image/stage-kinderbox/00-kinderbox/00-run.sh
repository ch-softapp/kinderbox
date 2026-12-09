#!/bin/bash -e
# Quelltext (vom Workflow als files/kinderbox.tar.gz abgelegt) ins Abbild kopieren
install -d "${ROOTFS_DIR}/opt/kinderbox/src"
tar -xzf files/kinderbox.tar.gz -C "${ROOTFS_DIR}/opt/kinderbox/src"
