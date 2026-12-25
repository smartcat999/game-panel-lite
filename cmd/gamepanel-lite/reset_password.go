package main

import (
	"crypto/rand"
	"fmt"
	"math/big"
	"os/signal"
	"strings"
	"syscall"

	"github.com/spf13/cobra"

	"github.com/smartcat999/game-panel-cloud/pkg/config"
	usermodel "github.com/smartcat999/game-panel-cloud/pkg/models/iam/user"
	"github.com/smartcat999/game-panel-cloud/pkg/repo"
)

const passwordAlphabet = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789"

func newResetPasswordCommand() *cobra.Command {
	var username string
	var newPassword string
	cmd := &cobra.Command{
		Use:   "reset-password",
		Short: "Reset a local user password directly in the database (recovery fallback)",
		RunE: func(cmd *cobra.Command, _ []string) error {
			return runResetPassword(cmd, username, newPassword)
		},
	}
	cmd.Flags().StringVarP(&username, "user", "u", "admin", "Username to reset password for")
	cmd.Flags().StringVarP(&newPassword, "password", "p", "", "New password (minimum 8 characters; leave empty to generate a random password)")
	return cmd
}

func runResetPassword(cmd *cobra.Command, username, newPassword string) error {
	username = strings.TrimSpace(username)
	if username == "" {
		return fmt.Errorf("--user is required")
	}
	generated := false
	if newPassword == "" {
		var err error
		newPassword, err = generateRandomPassword(14)
		if err != nil {
			return err
		}
		generated = true
	}
	if len(newPassword) < usermodel.MinPasswordLength {
		return fmt.Errorf("password must be at least %d characters", usermodel.MinPasswordLength)
	}
	ctx, stop := signal.NotifyContext(cmd.Context(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	cfg := config.Get()
	reg, closeDB, err := repo.Open(ctx, &cfg.Database)
	if err != nil {
		return fmt.Errorf("connect database: %w", err)
	}
	defer closeDB()

	op := usermodel.NewOperator(reg, nil)
	if err := op.ResetPassword(ctx, username, newPassword); err != nil {
		return fmt.Errorf("reset password for %q: %w", username, err)
	}
	if generated {
		fmt.Printf("Password reset for user %q.\nNew password: %s\n", username, newPassword)
	} else {
		fmt.Printf("Password reset for user %q.\n", username)
	}
	return nil
}

func generateRandomPassword(length int) (string, error) {
	out := make([]byte, length)
	limit := big.NewInt(int64(len(passwordAlphabet)))
	for i := range out {
		n, err := rand.Int(rand.Reader, limit)
		if err != nil {
			return "", fmt.Errorf("generate random password: %w", err)
		}
		out[i] = passwordAlphabet[n.Int64()]
	}
	return string(out), nil
}
