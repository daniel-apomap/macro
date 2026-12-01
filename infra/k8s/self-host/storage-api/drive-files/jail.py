"""Start one parser process with resource limits and a syscall deny list.

The supervisor runs this as a fresh child for every file:

    python3 -I jail.py FSIZE CPU_SECONDS ADDRESS_SPACE -- PROGRAM [ARG ...]

It never returns to the caller. It sets the limits, adds a seccomp filter on
top of the pod's RuntimeDefault profile, and replaces itself with PROGRAM.
The filter is inherited by every process the parser starts. With `--check`
instead of a program it proves the filter loads and blocks IP sockets.
"""

import errno
import os
import resource
import socket
import sys

import seccomp

# Parsers never need these. Most are also denied by RuntimeDefault for an
# unprivileged pod; repeating them here keeps the jail independent of the
# node's profile version.
DENIED = (
    "ptrace", "process_vm_readv", "process_vm_writev", "kcmp",
    "io_uring_setup", "io_uring_enter", "io_uring_register",
    "userfaultfd", "bpf", "perf_event_open",
    "unshare", "setns", "mount", "umount2", "pivot_root", "chroot",
    "keyctl", "add_key", "request_key",
)
# CLONE_NEWNS, NEWCGROUP, NEWUTS, NEWIPC, NEWUSER, NEWPID and NEWNET.
CLONE_NAMESPACES = (0x20000, 0x2000000, 0x4000000, 0x8000000, 0x10000000, 0x20000000, 0x40000000)
# Counts every thread of this UID on the node, so the pod uses its own UID.
MAX_PROCESSES = 512


def load_filter():
    rules = seccomp.SyscallFilter(seccomp.ALLOW)
    # No network for parsers, not even loopback: only local Unix sockets.
    rules.add_rule(seccomp.ERRNO(errno.EACCES), "socket",
                   seccomp.Arg(0, seccomp.NE, socket.AF_UNIX))
    for name in DENIED:
        rules.add_rule(seccomp.ERRNO(errno.EPERM), name)
    # clone3 passes flags in memory the filter cannot read. ENOSYS makes libc
    # fall back to clone, whose flags are checked.
    rules.add_rule(seccomp.ERRNO(errno.ENOSYS), "clone3")
    for flag in CLONE_NAMESPACES:
        rules.add_rule(seccomp.ERRNO(errno.EPERM), "clone",
                       seccomp.Arg(0, seccomp.MASKED_EQ, flag, flag))
    rules.load()


def limit(kind, value):
    resource.setrlimit(kind, (value, value))


def main(argv):
    if argv == ["--check"]:
        load_filter()
        try:
            socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        except PermissionError:
            return 0
        return 1

    fsize, cpu, address_space, separator, *command = argv
    if separator != "--" or not command:
        return 64
    limit(resource.RLIMIT_CORE, 0)
    limit(resource.RLIMIT_FSIZE, int(fsize))
    limit(resource.RLIMIT_NOFILE, 1024)
    limit(resource.RLIMIT_NPROC, MAX_PROCESSES)
    resource.setrlimit(resource.RLIMIT_CPU, (int(cpu), int(cpu) + 1))
    if int(address_space):
        limit(resource.RLIMIT_AS, int(address_space))
    load_filter()
    os.execv(command[0], command)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
